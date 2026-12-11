<script lang="ts">
import { onMount } from 'svelte';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import CopilotCliList, { type ShippedItem } from './CopilotCliList.svelte';
import Library, { type LibraryItem } from './Library.svelte';
import McpServers from './McpServers.svelte';

type Section = 'skills' | 'agents' | 'mcp';

let section = $state<Section>('skills');
/** On the Copilot backend, Skills and MCP show the CLI's own list first, and howlness's own library second. */
let view = $state<'copilot' | 'howlness'>('copilot');

const copilot = $derived(store.copilotResources);
const copilotMode = $derived(store.backend === 'copilot');
const cli = $derived(store.copilotCli);

const agentItems = $derived<LibraryItem[]>(store.presets.filter((preset) => !preset.hidden).map((preset) => ({
  id: preset.id,
  name: preset.name,
  description: preset.description,
  origin: preset.origin ?? 'builtin',
  source: preset.origin === 'project' ? '.github/agents' : preset.origin === 'user' ? 'Your library' : preset.origin === 'copilot' ? '~/.copilot/agents' : 'Howlness',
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
  disabled: skill.disabled,
})));

const shippedSkills = $derived<ShippedItem[]>(skillItems.filter((item) => item.origin === 'builtin').map((item) => ({ name: item.name, description: item.description })));
// The CLI's list replaces howlness's own scan of ~/.copilot, which would show the same entries twice.
const ownSkillItems = $derived(skillItems.filter((item) => item.origin !== 'copilot'));
const ownMcp = $derived(store.mcp.filter((server) => server.origin !== 'copilot'));

const skillTab = $derived(copilotMode && cli ? { count: cli.skills.length + shippedSkills.length, off: cli.skills.filter((r) => !r.enabled).length } : { count: skillItems.length, off: skillItems.filter((item) => item.disabled).length });
const mcpTab = $derived(copilotMode && cli ? { count: cli.mcp.length, off: cli.mcp.filter((r) => !r.enabled).length } : { count: store.mcp.length, off: store.mcp.filter((server) => !server.enabled).length });

const tabs = $derived<Array<{ id: Section; label: string; icon: 'sparkles' | 'bot' | 'plug'; count: number; off: number }>>([
  { id: 'skills', label: 'Skills', icon: 'sparkles', ...skillTab },
  { id: 'agents', label: 'Agents', icon: 'bot', count: agentItems.length, off: agentItems.filter((item) => item.disabled).length },
  { id: 'mcp', label: 'MCP servers', icon: 'plug', ...mcpTab },
]);

onMount(() => {
  void store.refreshLibrary();
});
</script>

{#snippet viewSwitch()}
  {#if copilotMode}
    <div class="subtabs" role="tablist" aria-label="Where to configure">
      <button type="button" role="tab" aria-selected={view === 'copilot'} class="subtab" class:active={view === 'copilot'} onclick={() => (view = 'copilot')}>Copilot CLI</button>
      <button type="button" role="tab" aria-selected={view === 'howlness'} class="subtab" class:active={view === 'howlness'} onclick={() => (view = 'howlness')}>Howlness library</button>
    </div>
  {/if}
{/snippet}

<div class="hl-scroll configure" style="padding:12px;display:grid;gap:12px;max-width:980px;margin:0 auto;align-content:start">
  <header class="configure-head">
    <h2><Icon name="wrench" size={16} /> Configure</h2>
    <span class="ws-faint small">Skills, agents and MCP servers that sessions can use. Changes apply to new sessions.</span>
    <span class="configure-spacer"></span>
    {#if copilotMode && cli?.available}
      <span class="hl-chip ok" title="As listed by the Copilot CLI">
        <Icon name="terminal" size={11} />Copilot backend · {cli.skills.length} skills · {cli.mcp.length} MCP
      </span>
    {:else if copilot?.found}
      <span class="hl-chip ok" title={copilot.home}>
        <Icon name="terminal" size={11} />Copilot found · {copilot.skills} skills · {copilot.agents} agents · {copilot.mcp} MCP
      </span>
    {:else if copilot}
      <span class="hl-chip" title={copilot.home}><Icon name="terminal" size={11} />Copilot folder not found</span>
    {/if}
  </header>

  <div class="configure-tabs" aria-label="Resource type" role="tablist">
    {#each tabs as tab (tab.id)}
      <button type="button" role="tab" aria-selected={section === tab.id} class="hl-tab" class:on={section === tab.id} onclick={() => (section = tab.id)}>
        <Icon name={tab.icon} size={14} /> {tab.label}
        <span class="ws-count">{tab.count}</span>
        {#if tab.off > 0}<span class="ws-tab-badge warn" title={`${tab.off} switched off`}>{tab.off} off</span>{/if}
      </button>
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
      <p class="ws-faint small configure-note">
        The Copilot CLI has no per-agent switch, so agents are managed here: Off hides one from howlness's agent list (the CLI's own
        <code>/agent</code> list is not changed).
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
  .configure-head { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
  .configure-head h2 { margin: 0; display: inline-flex; gap: 6px; align-items: center; font-size: 15px; }
  .configure-spacer { flex: 1; }
  .configure-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--border); }
</style>
