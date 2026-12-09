<script lang="ts">
import { onMount } from 'svelte';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Library, { type LibraryItem } from './Library.svelte';
import McpServers from './McpServers.svelte';

type Section = 'skills' | 'agents' | 'mcp';

let section = $state<Section>('skills');

const copilot = $derived(store.copilotResources);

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

const tabs = $derived<Array<{ id: Section; label: string; icon: 'sparkles' | 'bot' | 'plug'; count: number; off: number }>>([
  { id: 'skills', label: 'Skills', icon: 'sparkles', count: skillItems.length, off: skillItems.filter((item) => item.disabled).length },
  { id: 'agents', label: 'Agents', icon: 'bot', count: agentItems.length, off: agentItems.filter((item) => item.disabled).length },
  { id: 'mcp', label: 'MCP servers', icon: 'plug', count: store.mcp.length, off: store.mcp.filter((server) => !server.enabled).length },
]);

onMount(() => {
  void store.refreshLibrary();
});
</script>

<div class="hl-scroll configure" style="padding:12px;display:grid;gap:12px;max-width:980px;margin:0 auto;align-content:start">
  <header class="configure-head">
    <h2><Icon name="wrench" size={16} /> Configure</h2>
    <span class="ws-faint small">Skills, agents and MCP servers that sessions can use. Changes apply to new sessions.</span>
    <span class="configure-spacer"></span>
    {#if copilot?.found}
      <span class="hl-chip ok" title={copilot.home}>
        <Icon name="terminal" size={11} />Copilot CLI found · {copilot.skills} skills · {copilot.agents} agents · {copilot.mcp} MCP
      </span>
    {:else if copilot}
      <span class="hl-chip" title={copilot.home}><Icon name="terminal" size={11} />Copilot CLI folder not found</span>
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
    <Library
      kind="skill"
      title="Skills"
      blurb="Instructions loaded only when a task needs them. Upload many at once, or put a skill in .github/skills to share it with the repo."
      items={skillItems}
      cwd={store.cwd}
      projectCwd={store.cwd}
      onChanged={() => store.refreshLibrary()} />
  {:else if section === 'agents'}
    <Library
      kind="agent"
      title="Agents"
      blurb="The specialist an agent session starts with. Howlness ships a few; upload your own, install from GitHub, or add .github/agents to a repo."
      items={agentItems}
      cwd={store.cwd}
      projectCwd={store.cwd}
      onChanged={() => store.refreshLibrary()} />
  {:else}
    <McpServers
      servers={store.mcp}
      errors={store.mcpErrors}
      cwd={store.cwd}
      onChanged={() => store.refreshLibrary()} />
  {/if}
</div>

<style>
  .configure-head { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
  .configure-head h2 { margin: 0; display: inline-flex; gap: 6px; align-items: center; font-size: 15px; }
  .configure-spacer { flex: 1; }
  .configure-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--border); }
</style>
