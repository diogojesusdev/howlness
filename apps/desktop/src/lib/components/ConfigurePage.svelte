<script lang="ts">
import Chip from '../ui/Chip.svelte';
import Tab from '../ui/Tab.svelte';
import { onMount } from 'svelte';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import CopilotCliList, { type ShippedItem } from './CopilotCliList.svelte';
import Library, { type LibraryItem } from './Library.svelte';
import McpServers from './McpServers.svelte';
import CliTools from './CliTools.svelte';
import AgenticHooks from './AgenticHooks.svelte';
import type { SettingsSection } from '@howlness/protocol';

type Section = SettingsSection;

let section = $state<Section>('skills');
$effect(() => {
  if (!store.configureTarget) return;
  section = store.configureTarget;
  view = 'copilot';
  store.configureTarget = null;
  // Only the Copilot CLI lists take a link's entry as their filter; drop it when none is shown, so it cannot linger.
  const focus = store.settingsFocus;
  if (focus && section === 'hooks') {
    hookFocus = focus.name;
    store.settingsFocus = null;
  } else if (focus && !(store.backend === 'copilot' && (section === 'skills' || section === 'mcp'))) store.settingsFocus = null;
});
/** On the Copilot backend, Skills and MCP show the CLI's own list first, and howlness's own library second. */
let view = $state<'copilot' | 'howlness'>('copilot');
/** The hook a settings link named, opened in the editor. */
let hookFocus = $state<string | null>(null);

const copilot = $derived(store.copilotResources);
/** `Plugin · name` for an agent file inside an installed Copilot plugin, else null. */
const pluginOf = (file?: string | null): string | null => {
  const name = /[\\/]installed-plugins[\\/][^\\/]+[\\/]([^\\/]+)[\\/]agents[\\/]/.exec(file ?? '')?.[1];
  return name ? `Plugin · ${name}` : null;
};
const copilotMode = $derived(store.backend === 'copilot');
const cli = $derived(store.copilotCli);

const agentItems = $derived<LibraryItem[]>(store.presets.filter((preset) => !preset.hidden).map((preset) => ({
  id: preset.id,
  name: preset.name,
  description: preset.description,
  origin: preset.origin ?? 'builtin',
  source: preset.origin === 'project' ? '.github/agents' : preset.origin === 'user' ? 'Your library' : preset.origin === 'copilot' ? pluginOf(preset.path) ?? '~/.copilot/agents' : 'Howlness',
  path: preset.path ?? null,
  overridesBuiltin: preset.overridesBuiltin,
  disabled: preset.disabled,
})));
const skillItems = $derived<LibraryItem[]>(store.skills.map((skill) => ({
  id: skill.name,
  name: skill.name,
  description: skill.description,
  origin: skill.origin,
  source: skill.source,
  path: skill.path,
  overridesBuiltin: skill.overridesBuiltin,
  optIn: skill.optIn,
  disabled: skill.disabled,
})));

const shippedSkills = $derived<ShippedItem[]>(skillItems.filter((item) => item.origin === 'builtin').map((item) => ({ name: item.name, description: item.description })));
// The CLI's list replaces howlness's own scan of ~/.copilot, which would show the same entries twice.
const ownSkillItems = $derived(skillItems.filter((item) => item.origin !== 'copilot'));
const ownMcp = $derived(store.mcp.filter((server) => server.origin !== 'copilot'));

const skillTab = $derived(copilotMode && cli ? { count: cli.skills.length + shippedSkills.length, off: cli.skills.filter((r) => !r.enabled).length } : { count: skillItems.length, off: skillItems.filter((item) => item.disabled).length });
const mcpTab = $derived(copilotMode && cli ? { count: cli.mcp.length, off: cli.mcp.filter((r) => !r.enabled).length } : { count: store.mcp.length, off: store.mcp.filter((server) => !server.enabled).length });

const tabs = $derived<Array<{ id: Section; label: string; icon: 'sparkles' | 'bot' | 'plug' | 'terminal' | 'zap'; count?: number; off?: number }>>([
  { id: 'skills', label: 'Skills', icon: 'sparkles', ...skillTab },
  { id: 'agents', label: 'Agents', icon: 'bot', count: agentItems.length, off: agentItems.filter((item) => item.disabled).length },
  { id: 'mcp', label: 'MCP servers', icon: 'plug', ...mcpTab },
  { id: 'cli', label: 'CLI tools', icon: 'terminal' },
  { id: 'hooks', label: 'Agentic hooks', icon: 'zap', ...(store.hooksLoaded ? { count: store.hooks.length, off: store.hooks.filter((hook) => !hook.enabled).length } : {}) },
]);

onMount(() => {
  void store.refreshLibrary();
});
</script>

{#snippet viewSwitch()}
  {#if copilotMode}
    <div class="subtabs" role="tablist" aria-label="Where to configure">
      <Tab variant="sub" selected={view === 'copilot'} role="tab" aria-selected={view === 'copilot'} onclick={() => (view = 'copilot')}>Copilot CLI</Tab>
      <Tab variant="sub" selected={view === 'howlness'} role="tab" aria-selected={view === 'howlness'} onclick={() => (view = 'howlness')}>Howlness library</Tab>
    </div>
  {/if}
{/snippet}

<div class="hl-scroll configure" style="padding:8px 10px;width:100%;box-sizing:border-box;display:grid;gap:6px;max-width:1280px;margin:0 auto;align-content:start">
  <header class="configure-head">
    <h2><Icon name="wrench" size={16} /> Configure</h2>
    <span class="ws-faint small configure-sub" title="Skills, agents, MCP servers and CLI tools that sessions can use. Changes apply to new sessions; a workspace can override any of them in its Workspace settings → Capabilities.">What sessions can use. Changes apply to new sessions; a workspace can override them in Workspace settings → Capabilities.</span>
    <span class="configure-spacer"></span>
    {#if copilotMode && cli?.available}
      <Chip tone="ok" title="As listed by the Copilot CLI">
        <Icon name="terminal" size={11} />Copilot backend · {cli.skills.length} skills · {cli.mcp.length} MCP
      </Chip>
    {:else if copilot?.found}
      <Chip tone="ok" title={copilot.home}>
        <Icon name="terminal" size={11} />Copilot found · {copilot.skills} skills · {copilot.agents} agents · {copilot.mcp} MCP
      </Chip>
    {:else if copilot}
      <Chip title={copilot.home}><Icon name="terminal" size={11} />Copilot folder not found</Chip>
    {/if}
  </header>

  <div class="configure-tabs" aria-label="Resource type" role="tablist">
    {#each tabs as tab (tab.id)}
      <Tab variant="top" selected={section === tab.id} role="tab" aria-selected={section === tab.id} onclick={() => (section = tab.id)}>
        <Icon name={tab.icon} size={14} /> {tab.label}
        {#if tab.count !== undefined}<Chip variant="count">{tab.count}</Chip>{/if}
        {#if (tab.off ?? 0) > 0}<span class="ws-tab-badge warn" title={`${tab.off} switched off`}>{tab.off} off</span>{/if}
      </Tab>
    {/each}
  </div>

  {#if section === 'skills'}
    {@render viewSwitch()}
    {#if copilotMode && view === 'copilot'}
      <CopilotCliList kind="skill" shipped={shippedSkills} />
    {:else}
      <Library
        kind="skill"
        title="Skills"
        blurb="Instructions loaded only when a task needs them. Upload many at once, or put a skill in .github/skills to share it with the repo."
        items={copilotMode ? ownSkillItems : skillItems}
        copilotImport={!copilotMode}
        cwd={store.cwd}
        projectCwd={store.cwd}
        onChanged={() => store.refreshLibrary()} />
    {/if}
  {:else if section === 'agents'}
    {#if copilotMode}
      <p class="ws-faint small configure-note" title="The Copilot CLI has no per-agent switch, so agents are managed here: Off hides one from howlness's agent list (the CLI's own /agent list is not changed).">
        The Copilot CLI has no per-agent switch: Off hides an agent from howlness's list only (the CLI's <code>/agent</code> list is unchanged).
      </p>
    {/if}
    <Library
      kind="agent"
      title="Agents"
      blurb="The specialist an agent session starts with. Howlness ships a few; upload your own, install from GitHub, or add .github/agents to a repo."
      items={agentItems}
      copilotImport={!copilotMode}
      cwd={store.cwd}
      projectCwd={store.cwd}
      onChanged={() => store.refreshLibrary()} />
  {:else if section === 'cli'}
    <CliTools />
  {:else if section === 'hooks'}
    <AgenticHooks focus={hookFocus} />
  {:else}
    {@render viewSwitch()}
    {#if copilotMode && view === 'copilot'}
      <CopilotCliList kind="mcp" />
    {:else}
      <McpServers
        servers={copilotMode ? ownMcp : store.mcp}
        errors={store.mcpErrors}
        copilotImport={!copilotMode}
        cwd={store.cwd}
        onChanged={() => store.refreshLibrary()} />
    {/if}
  {/if}
</div>

<style>
  .configure-head { display: flex; gap: 10px; align-items: center; min-width: 0; }
  .configure-head h2 { margin: 0; display: inline-flex; gap: 6px; align-items: center; font-size: 14px; }
  .configure-sub { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .configure-spacer { flex: 1; }
  .configure-note { margin: 0; }
  .configure-tabs { display: flex; gap: 2px; border-bottom: 1px solid var(--border); }
  .configure-tabs :global(.hl-tab) { padding-top: 5px; padding-bottom: 5px; }
  .configure :global(.subtabs) { margin-bottom: 0; }
  .configure :global(.subtabs .subtab) { padding: 4px 10px; font-size: 12px; border-bottom-width: 2px; }
</style>
