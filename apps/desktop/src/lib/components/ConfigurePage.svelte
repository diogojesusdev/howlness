<script lang="ts">
import Chip from '../ui/Chip.svelte';
import Tab from '../ui/Tab.svelte';
import { onMount } from 'svelte';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Library, { type LibraryItem } from './Library.svelte';
import McpServers from './McpServers.svelte';
import CliTools from './CliTools.svelte';
import AgenticHooks from './AgenticHooks.svelte';
import type { SettingsSection } from '@howlness/protocol';
import { unlistedCliRows } from '../resourceSources';

type Section = SettingsSection;

let section = $state<Section>('skills');
$effect(() => {
  if (!store.configureTarget) return;
  section = store.configureTarget;
  store.configureTarget = null;
  // The skill and MCP lists take a link's entry as their filter; drop it anywhere else, so it cannot linger.
  const focus = store.settingsFocus;
  if (focus && section === 'hooks') {
    hookFocus = focus.name;
    store.settingsFocus = null;
  } else if (focus && section !== 'skills' && section !== 'mcp') store.settingsFocus = null;
});
/** The hook a settings link named, opened in the editor. */
let hookFocus = $state<string | null>(null);

const copilot = $derived(store.copilotResources);
/** `Plugin · name` for an agent file inside an installed Copilot plugin, else null. */
const pluginOf = (file?: string | null): string | null => {
  const name = /[\\/]installed-plugins[\\/][^\\/]+[\\/]([^\\/]+)[\\/]agents[\\/]/.exec(file ?? '')?.[1];
  return name ? `Plugin · ${name}` : null;
};
const copilotMode = $derived(store.backend === 'copilot');
/** A shipped hook the user edited is listed once, as the edit. */
const activeHooks = $derived(store.hooks.filter((hook) => !hook.shadowed));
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
  group: preset.origin === 'copilot' ? pluginOf(preset.path) ?? undefined : undefined,
  edit: preset.edit,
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
  edit: skill.edit,
})));

/**
 * On the Copilot backend the CLI's own list replaces howlness's scan of ~/.copilot (it also knows plugin and built-in
 * skills); a CLI row for a folder howlness already lists (~/.agents, the workspace) is left out so nothing shows twice.
 */
const shownSkills = $derived.by<LibraryItem[]>(() => {
  if (!copilotMode || !cli?.available) return skillItems;
  const own = skillItems.filter((item) => item.origin !== 'copilot');
  return [...own, ...unlistedCliRows(cli.skills, own.map((item) => item.path)).map((row) => ({
    id: row.name,
    name: row.name,
    description: row.detail ?? '',
    origin: 'copilot' as const,
    source: row.group,
    group: row.group,
    path: row.detail,
    disabled: !row.enabled,
    cli: true,
    edit: row.edit,
  }))];
});

const skillTab = $derived({ count: shownSkills.length, off: shownSkills.filter((item) => item.disabled).length });
const mcpTab = $derived(copilotMode && cli?.available
  ? { count: store.mcp.filter((server) => server.origin !== 'copilot').length + unlistedCliRows(cli.mcp, []).length, off: 0 }
  : { count: store.mcp.length, off: store.mcp.filter((server) => !server.enabled).length });

const tabs = $derived<Array<{ id: Section; label: string; icon: 'sparkles' | 'bot' | 'plug' | 'terminal' | 'zap'; count?: number; off?: number }>>([
  { id: 'skills', label: 'Skills', icon: 'sparkles', ...skillTab },
  { id: 'agents', label: 'Personas', icon: 'bot', count: agentItems.length, off: agentItems.filter((item) => item.disabled).length },
  { id: 'mcp', label: 'MCP servers', icon: 'plug', ...mcpTab },
  { id: 'cli', label: 'CLI tools', icon: 'terminal' },
  { id: 'hooks', label: 'Agentic hooks', icon: 'zap', ...(store.hooksLoaded ? { count: activeHooks.length, off: activeHooks.filter((hook) => !hook.enabled).length } : {}) },
]);

onMount(() => {
  void store.refreshLibrary();
});
</script>

<div class="hl-scroll configure" style="padding:8px 10px;width:100%;box-sizing:border-box;display:grid;gap:6px;max-width:1280px;margin:0 auto;align-content:start">
  <header class="configure-head">
    <h2><Icon name="wrench" size={16} /> Capabilities</h2>
    <span class="ws-faint small configure-sub" title="Skills, personas, MCP servers and CLI tools that sessions can use. Changes apply to new sessions; a workspace can override any of them in its Workspace settings → Capabilities.">What sessions can use. Changes apply to new sessions; a workspace can override them in Workspace settings → Capabilities.</span>
    <span class="configure-spacer"></span>
    {#if copilotMode && cli?.available}
      <Chip tone="ok" title="As listed by the Copilot CLI">
        <Icon name="terminal" size={11} />Copilot backend · {cli.skills.length} skills · {cli.mcp.length} MCP
      </Chip>
    {:else if copilot?.found}
      <Chip tone="ok" title={copilot.home}>
        <Icon name="terminal" size={11} />Copilot found · {copilot.skills} skills · {copilot.agents} personas · {copilot.mcp} MCP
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
    <Library
      kind="skill"
      title="Skills"
      blurb="Instructions loaded only when a task needs them. Upload many at once, or put a skill in .github/skills to share it with the repo."
      items={shownSkills}
      copilotImport={!copilotMode}
      cwd={store.cwd}
      projectCwd={store.cwd}
      onChanged={() => store.refreshLibrary()} />
  {:else if section === 'agents'}
    {#if copilotMode}
      <p class="ws-faint small configure-note" title="The Copilot CLI has no per-agent switch, so personas (Copilot agents) are managed here: Off hides one from howlness's persona list (the CLI's own /agent list is not changed).">
        The Copilot CLI has no per-agent switch: Off hides a persona from howlness's list only (the CLI's <code>/agent</code> list is unchanged).
      </p>
    {/if}
    <Library
      kind="agent"
      title="Personas"
      blurb="The specialist a session starts as: a Copilot agent file (.agent.md). Howlness ships a few; upload your own, install from GitHub, or add .github/agents to a repo."
      items={agentItems}
      copilotImport={!copilotMode}
      cwd={store.cwd}
      projectCwd={store.cwd}
      onChanged={() => store.refreshLibrary()} />
  {:else if section === 'cli'}
    <CliTools />
  {:else if section === 'hooks'}
    <AgenticHooks focus={hookFocus} onFocusHandled={() => (hookFocus = null)} />
  {:else}
    <McpServers
      servers={store.mcp}
      cliRows={copilotMode && cli?.available ? cli.mcp : null}
      errors={store.mcpErrors}
      copilotImport={!copilotMode}
      cwd={store.cwd}
      onChanged={() => store.refreshLibrary()} />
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
