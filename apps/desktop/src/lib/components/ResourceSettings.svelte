<script lang="ts">
import { onMount, untrack } from 'svelte';
import { store } from '../store.svelte';
import Library, { type LibraryItem } from './Library.svelte';
import McpServers from './McpServers.svelte';
import CliTools from './CliTools.svelte';
import AgenticHooks from './AgenticHooks.svelte';
import type { SettingsSection } from '@howlness/protocol';
import { unlistedCliRows } from '../resourceSources';
import { pluginOf, resourceOrigin } from '../resourceOrigin';

/** One of the lists of what sessions can use, for every workspace: a section of Settings. */
let { section }: { section: SettingsSection } = $props();

// The other lists take a link's entry as their search; the hook list opens it in the editor.
$effect(() => {
  const focus = store.settingsFocus;
  if (section !== 'hooks' || !focus || focus.level !== 'app' || focus.section !== 'hooks') return;
  untrack(() => { hookFocus = focus.name; store.settingsFocus = null; });
});
/** The hook a settings link named, opened in the editor. */
let hookFocus = $state<string | null>(null);

const copilot = $derived(store.copilotResources);
const copilotMode = $derived(store.backend === 'copilot');
const cli = $derived(store.copilotCli);

const agentItems = $derived<LibraryItem[]>(store.presets.filter((preset) => !preset.hidden).map((preset) => ({
  id: preset.id,
  name: preset.name,
  description: preset.description,
  origin: preset.origin ?? 'builtin',
  source: resourceOrigin({ kind: 'agent', origin: preset.origin ?? 'builtin', path: preset.path, overridesBuiltin: preset.overridesBuiltin }) ?? 'Howlness',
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
  source: resourceOrigin({ kind: 'skill', origin: skill.origin, source: skill.source, path: skill.path, overridesBuiltin: skill.overridesBuiltin }) ?? skill.source,
  path: skill.path,
  overridesBuiltin: skill.overridesBuiltin,
  optIn: skill.optIn,
  disabled: skill.disabled,
  persistent: skill.persistent,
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
    source: resourceOrigin({ kind: 'skill', origin: 'copilot', group: row.group, path: row.detail }) ?? row.group,
    group: row.group,
    path: row.detail,
    disabled: !row.enabled,
    cli: true,
    persistable: row.persistable,
    persistent: row.persistent,
    edit: row.edit,
  }))];
});


onMount(() => {
  void store.refreshLibrary();
});
</script>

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
      <p class="ws-faint small configure-note" data-tip="The Copilot CLI has no per-agent switch, so personas (Copilot agents) are managed here: Off hides one from howlness's persona list (the CLI's own /agent list is not changed).">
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

<style>
  .configure-note { margin: 0; }
</style>
