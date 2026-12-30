<script lang="ts">
import { tick } from 'svelte';
import type { IconName } from '../icons';
import IconButton from '../ui/IconButton.svelte';
import SearchField from '../ui/SearchField.svelte';
import Tab from '../ui/Tab.svelte';
import Button from '../ui/Button.svelte';
import type { AssetOrigin, ConfigField, ContextTier, ModelInfo, SessionMode } from '@howlness/protocol';
import { contextTiers, fmtContext, shortModel } from '../format';
import { effortLevels } from '../modelEffort';
import { contextChoiceOptions } from '../openspec/stageContext';
import { PICKER_TABS, countByTab, emptyTabLine, openTab, tabOfOrigin, type PickerTab } from '../pickerTabs';
import { floating } from '../ui/floating';
import { isPendingConfig, pendingApplyAria, pendingApplyCount, pendingApplyTitle } from '../pendingConfig';
import { APPROVAL_MODES, approvalMode } from '../permissions';
import { chatStore } from '../store.svelte';
const store = chatStore();
import Icon from './Icon.svelte';
import ResourceActions from './ResourceActions.svelte';
import Spinner from './Spinner.svelte';

/**
 * The settings of a prompt behind one button that reads as the answer: "Mock Coder · high · 128k context · Allow reads". It opens one
 * panel with every setting and its value; a row opens its choices in the same panel. `answer` is the question card's.
 */
let { answer = false }: { answer?: boolean } = $props();

type Picker = 'preset' | 'model' | 'thinking' | 'context' | 'mode' | 'skills' | 'approvals' | null;
/** Which source tab a picker shows, and which one the user last chose there. */
type OriginTabs = { current: PickerTab; chosen: PickerTab | null };
/** The panel is open. */
let panel = $state(false);
/** The setting whose choices the panel shows; null lists every setting. */
let open = $state<Picker>(null);
let pop = $state<HTMLElement | null>(null);
let button = $state<HTMLButtonElement | null>(null);
let search = $state('');
/** The picker whose change is being saved on the session. */
let saving = $state<Picker>(null);
let presetTabs = $state<OriginTabs>({ current: 'workspace', chosen: null });
let skillTabs = $state<OriginTabs>({ current: 'workspace', chosen: null });

const preset = $derived(store.presets.find((item) => item.id === store.picks.presetId) ?? store.presets[0] ?? null);
/** A model picked mid-turn that waits for the next prompt: the running turn is still on the old one. */
const pendingModel = $derived(store.session(store.sessionId)?.pendingModel ?? null);
/** The other settings picked mid-turn, which apply from the next prompt (or Apply now). */
const pendingConfig = $derived<ConfigField[]>(store.session(store.sessionId)?.pendingConfig ?? []);
/** Everything that waits, each field once: the deferred model shares the pill with the other picks. */
const waiting = $derived<ConfigField[]>(pendingModel ? [...new Set<ConfigField>([...pendingConfig, 'model'])] : pendingConfig);
const applyCount = $derived(pendingApplyCount(waiting));
const applyTitle = $derived(pendingApplyTitle(waiting));
const applyAria = $derived(pendingApplyAria(waiting));
const running = $derived(store.session(store.sessionId)?.state === 'running');
/** One pill applies every waiting pick, and it exists only while it has something to apply. */
const canApplyNow = $derived(!answer && applyCount > 0 && running);

/**
 * Whether this picker's value, picked during the running turn, is not in force yet. Effort cannot be
 * one of them any more (PI takes it on the running turn's next request), so its mark only lights up
 * on a session recorded by an older build; see `pendingConfig.ts`.
 */
function waits(field: ConfigField): boolean {
  // In a question card the turn is held for the answer: nothing drifts, the picks apply with the answer.
  if (answer) return false;
  return isPendingConfig(waiting, field);
}

/** What a setting is, and what a waiting value means for this turn. */
function pickTitle(field: ConfigField, base: string): string {
  return waits(field) ? `${base} · applies from your next prompt, not to the turn that is running` : base;
}

const model = $derived(store.pickerModels.find((item) => `${item.provider}/${item.id}` === store.picks.model) ?? null);
const thinking = $derived(store.picks.thinking || 'high');
/** Copilot's `auto` picks the model and its effort itself, and a model without reasoning has no effort to choose. */
const fusion = $derived(model?.provider === 'copilot' && model.id === 'fusion');
const noEffort = $derived(!fusion && model?.provider === 'copilot' && (model.id === 'auto' || model.reasoning === false));
const mode = $derived(store.picks.mode || 'normal');
const pickerBackend = $derived(store.activeSession?.backend ?? store.backend);
const copilot = $derived(pickerBackend === 'copilot');
const keyProblem = $derived(pickerBackend === 'deepseek' ? store.app?.deepseekKeyProblem ?? null : store.app?.openrouterKeyProblem ?? null);
const contextOptions = $derived(store.activeSession
  ? store.activeSession.contextOptions ?? []
  : contextChoiceOptions({ copilot: true, sizes: model?.contextSizes, current: '', emptyLabel: null }).map((item) => ({ value: item.value as ContextTier, name: item.label })));
const contextLimits = $derived(contextTiers(model?.contextWindow));
const contextLabel = $derived(copilot
  ? contextOptions.find((item) => item.value === store.picks.contextTier)?.name ?? 'Default'
  : store.picks.contextLimit ? fmtContext(store.picks.contextLimit) : 'Model max');

const MODES: Array<{ id: SessionMode; hint: string }> = [
  { id: 'autopilot', hint: 'Keeps going until the goal is done; asks only when it truly cannot continue.' },
  { id: 'normal', hint: 'Adversarial: thinks harder about each decision and asks whenever something is unclear.' },
];

const models = $derived.by(() => {
  const query = search.trim().toLowerCase();
  const list = store.pickerModels.filter((item) => !query || `${item.id} ${item.name}`.toLowerCase().includes(query));
  return list.slice(0, 80);
});

/** The active workspace's lists when they are loaded: a skill or agent it switched off is not offered. */
const sourcePresets = $derived(store.scopePickersFor === store.scopeId ? store.scopePresets : store.presets);
const sourceSkills = $derived(store.scopePickersFor === store.scopeId ? store.scopeSkills : store.skills);
const listedPresets = $derived(sourcePresets.filter((item) => !item.hidden && (!item.disabled || item.id === store.picks.presetId)));
const presetCounts = $derived(countByTab(listedPresets));
const presetItems = $derived.by(() => {
  const query = search.trim().toLowerCase();
  return listedPresets
    .filter((item) => tabOfOrigin(item.origin) === presetTabs.current)
    .filter((item) => !query || `${item.name} ${item.description ?? ''}`.toLowerCase().includes(query));
});

const listedSkills = $derived.by(() => {
  const rank: Record<AssetOrigin, number> = { project: 0, user: 1, copilot: 2, plugin: 2, builtin: 3 };
  return sourceSkills
    .filter((skill) => !skill.disabled)
    .sort((a, b) => (rank[a.origin] - rank[b.origin]) || a.name.localeCompare(b.name));
});
const skillCounts = $derived(countByTab(listedSkills));
/** The first picked skill's source is the tab the skills picker opens on. */
const pickedSkillOrigin = $derived(sourceSkills.find((skill) => skill.name === store.picks.skills[0])?.origin ?? null);
const skills = $derived.by(() => {
  const query = search.trim().toLowerCase();
  return listedSkills
    .filter((skill) => tabOfOrigin(skill.origin) === skillTabs.current)
    .filter((skill) => !query || `${skill.name} ${skill.description} ${skill.source}`.toLowerCase().includes(query));
});
const skillsNote = $derived.by(() => {
  if (store.skills.length === 0) return 'No skills found in this folder.';
  if (skillCounts[skillTabs.current] === 0) return emptyTabLine('skills', skillTabs.current);
  return skills.length === 0 ? 'No skills match.' : '';
});

function originLabel(origin?: AssetOrigin): string {
  return origin === 'project' ? 'this folder' : origin === 'user' ? 'my library' : origin === 'copilot' ? 'copilot cli' : origin === 'plugin' ? 'copilot plugin' : 'howlness';
}

const thinkingLevels = $derived(effortLevels(store.pickerModels, store.picks.model));


function chooseTab(kind: 'preset' | 'skills', tab: PickerTab) {
  const tabs = kind === 'preset' ? presetTabs : skillTabs;
  tabs.current = tab;
  tabs.chosen = tab;
}

function tabKey(event: KeyboardEvent, kind: 'preset' | 'skills') {
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
  if (!step) return;
  const row = (event.currentTarget as HTMLElement).closest('[role="tablist"]');
  const tabs = row ? [...row.querySelectorAll<HTMLElement>('[role="tab"]')] : [];
  const next = tabs[tabs.indexOf(event.currentTarget as HTMLElement) + step];
  const tab = next?.dataset.tab as PickerTab | undefined;
  if (!next || !tab) return;
  event.preventDefault();
  chooseTab(kind, tab);
  next.focus();
}

async function apply(picker: Picker, kind: 'presetId' | 'model' | 'thinking' | 'contextLimit' | 'contextTier' | 'mode' | 'skills' | 'approvals', value: string | string[] | number | null, keepOpen = false) {
  if (!keepOpen && open) void toggle(null);
  saving = picker;
  try {
    // From the ask card a model change is a plain setting, never the mid-turn dialog.
    await store.setPick(kind, value, answer && kind === 'model' ? { modelTiming: 'now' } : {});
  } finally {
    saving = null;
  }
}

/**
 * The tool-approval mode of this session. A session without its own mode follows the
 * global one from Settings, so the picker shows that one rather than guessing.
 * Read-only review sessions and the My Notes guard stay enforced either way.
 */
const approvals = $derived(store.picks.approvals ?? store.app?.settings.approvalPolicy?.mode ?? 'auto');
const approvalsLabel = $derived(approvalMode(approvals));

/** The current value of each setting. */
const current = $derived<Record<string, string>>({
  preset: preset?.name ?? 'Default',
  model: fusion ? 'Copilot Fusion' : model ? shortModel(model.id) : (store.picks.model ?? 'default'),
  effort: noEffort ? 'auto' : thinking,
  context: contextLabel,
  mode,
  skills: store.picks.skills.length ? store.picks.skills.join(', ') : 'auto',
  approvals: approvalsLabel.label,
});
async function chooseModel(item: ModelInfo) {
  await apply('model', 'model', `${item.provider}/${item.id}`);
}

const canPickPersona = $derived(store.presets.length > 0 && !preset?.hidden);
type Row = { id: Exclude<Picker, null>; field: ConfigField; icon: IconName; label: string; value: string; about: string; off?: boolean };
/** Every setting, in the order you would decide them: who answers, on what, how hard, with how much, and how freely. */
const rows = $derived<Row[]>([
  // A hidden preset (the Workspace Master) is implicit to its session: nothing to choose, so no row.
  ...(canPickPersona
    ? [{ id: 'preset', field: 'preset', icon: 'bot', label: 'Persona', value: current.preset!, about: 'The system prompt and tools the agent works with; a change applies from your next prompt' } satisfies Row] : []),
  { id: 'model', field: 'model', icon: 'cpu', label: 'Model', value: current.model!, about: 'The model this session runs on' },
  { id: 'thinking', field: 'effort', icon: 'gauge', label: 'Effort', value: current.effort!, off: noEffort,
    about: fusion ? 'Copilot Fusion tier for the next turn' : noEffort ? 'This model has no reasoning effort to choose (Copilot picks it itself)' : 'How long the model reasons before it answers' },
  { id: 'context', field: 'context', icon: 'layers', label: 'Context', value: contextLabel, off: saving === 'context',
    about: copilot ? 'Choices supported by the Copilot CLI' : 'Token limit before the chat is compacted' },
  { id: 'mode', field: 'mode', icon: 'sliders', label: 'Mode', value: mode, about: 'How freely the agent works before asking you' },
  { id: 'skills', field: 'skills', icon: 'blocks', label: 'Skills', value: current.skills!, about: 'Skills forced for this session; auto lets the model choose' },
  { id: 'approvals', field: 'approvals', icon: approvalsLabel.icon, label: 'Permissions', value: approvalsLabel.label,
    about: `${approvalsLabel.hint}${store.picks.approvals ? '' : ' (from Settings)'}` },
]);
const openRow = $derived(rows.find((row) => row.id === open) ?? null);
/** The context size in numbers where they are known: the cap picked, or the model's own window when nothing caps it. */
const contextWords = $derived.by(() => {
  if (!copilot) return store.picks.contextLimit || model?.contextWindow ? `${fmtContext((store.picks.contextLimit ?? model?.contextWindow)!)} context` : contextLabel;
  const size = model?.contextSizes?.[store.picks.contextTier ?? 'default'];
  return `${size ? fmtContext(size) : contextLabel} context`;
});
const skillCount = $derived(store.picks.skills.length);
/**
 * What the button says, in the order of the panel. A setting left on its usual value (the Default persona, normal mode,
 * automatic skills) says nothing; the skills are a count, and their names are in the tooltip.
 */
const summary = $derived([
  ...(canPickPersona && preset && preset.id !== 'default' ? [{ id: 'preset', text: preset.name }] : []),
  { id: 'model', text: current.model! },
  { id: 'effort', text: current.effort! },
  { id: 'context', text: contextWords },
  ...(mode === 'normal' ? [] : [{ id: 'mode', text: mode }]),
  ...(skillCount ? [{ id: 'skills', text: `${skillCount} skill${skillCount === 1 ? '' : 's'}` }] : []),
  { id: 'approvals', text: approvalsLabel.label },
]);

async function toggle(next: Picker): Promise<void> {
  const from = open;
  open = next;
  search = '';
  if (open === 'preset') presetTabs.current = openTab(presetCounts, preset?.origin, presetTabs.chosen);
  if (open === 'skills') skillTabs.current = openTab(skillCounts, pickedSkillOrigin, skillTabs.chosen);
  await tick();
  // The panel swaps its content: the focus goes to the search or the first choice, and back to the row it came from.
  (next ? pop?.querySelector<HTMLElement>('input[type="text"], .hl-picker-item.on, button.hl-picker-item') : pop?.querySelector<HTMLElement>(`[data-row="${from}"]`))?.focus();
}
function close(refocus = false): void {
  panel = false;
  open = null;
  if (refocus) button?.focus();
}
function keys(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    if (open) void toggle(null); else close(true);
    return;
  }
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
  if (!step || !pop) return;
  const items = [...pop.querySelectorAll<HTMLElement>('button.hl-picker-btn:not(:disabled), button.hl-picker-item')];
  const at = items.indexOf(document.activeElement as HTMLElement);
  event.preventDefault();
  items[(at + step + items.length) % items.length]?.focus();
}
</script>

<svelte:window onclick={(event) => {
  const target = event.target as HTMLElement | null;
  // A choice that swaps the panel's content is already off the page when this runs: it was inside.
  if (panel && target?.isConnected && !target.closest('.hl-pickers, .hl-picker-pop')) close();
}} />

{#snippet originTabs(kind: 'preset' | 'skills', counts: Record<PickerTab, number>, current: PickerTab)}
  <div class="subtabs hl-picker-tabs" role="tablist" aria-label={kind === 'preset' ? 'Persona source' : 'Skill source'}>
    {#each PICKER_TABS as tab (tab.id)}
      <Tab variant="sub" role="tab" selected={current === tab.id} aria-selected={current === tab.id} data-tab={tab.id}
        onclick={() => chooseTab(kind, tab.id)} onkeydown={(event: KeyboardEvent) => tabKey(event, kind)}>
        {tab.label} <span class="subtab-count">{counts[tab.id]}</span>
      </Tab>
    {/each}
  </div>
{/snippet}


{#snippet choices(kind: Picker)}
  {#if kind === 'model'}
    <SearchField bind:value={search} noun="models" class="hl-picker-search" />
    {#if store.picks.model && !store.pickerModels.some((item) => `${item.provider}/${item.id}` === store.picks.model)}
      <div class="hl-picker-item"><small>This session runs on {shortModel(store.picks.model)}, which Settings › Models does not allow: it keeps running there, and this list only offers the allowed models.</small></div>
    {/if}
    {#each models as item (`${item.provider}/${item.id}`)}
      <button type="button" class="hl-picker-item" class:on={`${item.provider}/${item.id}` === store.picks.model} role="menuitem"
        onclick={() => chooseModel(item)}>
        <span>{item.name}</span>
        <small>{item.id}{item.contextWindow ? ` · ${fmtContext(item.contextWindow)} ctx` : ''}{item.pricing ? ` · $${item.pricing.input}/M in` : ''}{item.copilotUsage ? ` · ${item.copilotUsage}` : ''}</small>
      </button>
    {/each}
    {#if models.length === 0}<div class="hl-picker-item"><small>{keyProblem?.text ?? 'No models. Finish the backend setup in Settings, or allow a model in Settings › Models.'}</small></div>{/if}
  {:else if kind === 'thinking'}
    {#each thinkingLevels as level (level)}
      <button type="button" class="hl-picker-item" class:on={level === thinking} role="menuitem"
        onclick={() => apply('thinking', 'thinking', level)}>
        <span>{level}</span>
      </button>
    {/each}
  {:else if kind === 'approvals'}
    {#each APPROVAL_MODES as item (item.value)}
      <button type="button" class="hl-picker-item" class:on={item.value === approvals} role="menuitem"
        title={item.hint}
        onclick={() => apply('approvals', 'approvals', item.value)}>
        <span><Icon name={item.icon} size={12} /> {item.label}</span>
        <small>{item.hint}</small>
      </button>
    {/each}
  {:else if kind === 'mode'}
    {#each MODES as item (item.id)}
      <button type="button" class="hl-picker-item" class:on={item.id === mode} role="menuitem" title={item.hint}
        onclick={() => apply('mode', 'mode', item.id)}>
        <span>{item.id}</span>
        <small>{item.hint}</small>
      </button>
    {/each}
  {:else if kind === 'preset'}
    <SearchField bind:value={search} noun="personas" class="hl-picker-search" />
    {@render originTabs('preset', presetCounts, presetTabs.current)}
    {#each presetItems as item (item.id)}
      <div class="hl-picker-row">
        <button type="button" class="hl-picker-item" class:on={item.id === store.picks.presetId} role="menuitem"
          title={`${originLabel(item.origin)}${item.description ? ` · ${item.description}` : ''}`}
          onclick={() => apply('preset', 'presetId', item.id)}>
          <span>{item.name}</span>
        </button>
        <ResourceActions inline resource={{ kind: 'agent', name: item.id, cwd: store.cwd ?? '', scopeId: store.scopeId }} folder={item.origin !== 'builtin'} />
      </div>
    {/each}
    {#if presetCounts[presetTabs.current] === 0}
      <div class="hl-picker-item"><small>{emptyTabLine('agents', presetTabs.current)}</small></div>
    {:else if presetItems.length === 0}
      <div class="hl-picker-item"><small>No personas match.</small></div>
    {/if}
    <button type="button" class="hl-picker-item hl-picker-manage" onclick={() => { close(); store.openSettingsTab('agents'); }}>
      <span><Icon name="settings" size={12} /> Manage personas</span>
    </button>
  {:else if kind === 'skills'}
    {#if store.skills.length > 8}
      <SearchField bind:value={search} noun="skills" class="hl-picker-search" />
    {/if}
    <button type="button" class="hl-picker-item multi" title="PI picks the skill from its name and description." onclick={() => apply('skills', 'skills', [], true)}>
      <input type="checkbox" class="hl-picker-check" checked={store.picks.skills.length === 0} tabindex="-1" aria-hidden="true" />
      <span>Automatic</span>
    </button>
    {@render originTabs('skills', skillCounts, skillTabs.current)}
    {#each skills as skill (skill.path)}
      <div class="hl-picker-row">
        <button type="button" class="hl-picker-item multi" class:on={store.picks.skills.includes(skill.name)} role="menuitem"
          title={`${skill.source} · ${skill.description || skill.name}`}
          onclick={() => {
            const next = store.picks.skills.includes(skill.name)
              ? store.picks.skills.filter((name: string) => name !== skill.name)
              : [...store.picks.skills, skill.name];
            void apply('skills', 'skills', next, true);
          }}>
          <input type="checkbox" class="hl-picker-check" checked={store.picks.skills.includes(skill.name)} tabindex="-1" aria-hidden="true" />
          <span>{skill.name}</span>
        </button>
        <ResourceActions inline resource={{ kind: 'skill', name: skill.name, cwd: store.cwd ?? '', scopeId: store.scopeId }} />
      </div>
    {/each}
    {#if skillsNote}
      <div class="hl-picker-item"><small>{skillsNote}</small></div>
    {/if}
    <button type="button" class="hl-picker-item hl-picker-manage" onclick={() => { close(); store.openSettingsTab('skills'); }}>
      <span><Icon name="settings" size={12} /> Manage skills</span>
    </button>
  {:else if kind === 'context'}
    {#if copilot}
      {#each contextOptions as item (item.value)}
        <button type="button" class="hl-picker-item" class:on={item.value === (store.picks.contextTier ?? 'default')} role="menuitem"
          onclick={() => apply('context', 'contextTier', item.value)}>
          <span>{item.name}</span>
          <small>{item.value === 'long_context' ? 'Extended window; availability and pricing depend on the model.' : 'The model’s standard context window.'}</small>
        </button>
      {/each}
      {#if contextOptions.length === 0}<div class="hl-picker-item"><small>This model or CLI version does not expose context-size choices.</small></div>{/if}
    {:else}
      {#if !model}<div class="hl-picker-item"><small>{store.pickerModels.length ? 'Select a model to choose a token limit.' : 'Waiting for the model catalog.'}</small></div>{/if}
      <button type="button" class="hl-picker-item" class:on={store.picks.contextLimit === null} role="menuitem"
        onclick={() => apply('context', 'contextLimit', null)}>
        <span>Model maximum{model?.contextWindow ? ` · ${fmtContext(model.contextWindow)} tokens` : ''}</span>
      </button>
      {#each contextLimits as size (size)}
        <button type="button" class="hl-picker-item" class:on={size === store.picks.contextLimit} role="menuitem"
          onclick={() => apply('context', 'contextLimit', size)}>
          <span>{fmtContext(size)} tokens</span>
        </button>
      {/each}
    {/if}
  {/if}
{/snippet}

<div class="hl-pickers">
  <button type="button" class="hl-set-btn" class:on={panel} class:pending={applyCount > 0 && !answer} bind:this={button} aria-haspopup="dialog" aria-expanded={panel}
    aria-label={`Prompt settings: ${summary.map((part) => part.text).join(' · ')}`} data-tip={panel ? undefined : rows.map((row) => `${row.label}: ${row.value}`).join('\n')}
    onclick={() => { if (panel) close(); else { panel = true; void tick().then(() => pop?.querySelector<HTMLElement>('.hl-picker-btn')?.focus()); } }}>
    {#if saving}<Spinner size={12} />{:else}<Icon name="sliders" size={13} />{/if}
    <span class="hl-set-text">{#each summary as part, index (part.id)}<span class="hl-set-part" class:strong={part.id === 'model' || part.id === 'preset'}><span>{part.text}</span>{#if index < summary.length - 1}{' · '}{/if}</span>{/each}</span>
    <Icon name="chevron-down" size={12} />
  </button>
  {#if panel}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div class="hl-picker-pop hl-set-pop" role="dialog" tabindex="-1" aria-label={openRow ? openRow.label : 'Prompt settings'} bind:this={pop} use:floating={{ maxHeight: 420 }} onkeydown={keys}>
      {#if openRow}
        <div class="hl-set-head"><IconButton bare icon="arrow-left" label="Back to every setting" onclick={() => void toggle(null)} /><strong>{openRow.label}</strong><small>{openRow.about}</small></div>
        {@render choices(open)}
      {:else}
        {#each rows as row (row.id)}
          <button type="button" class="hl-picker-btn" class:pending={waits(row.field)} data-row={row.id} disabled={row.off} data-tip={waits(row.field) || row.off ? pickTitle(row.field, row.about) : undefined} onclick={() => void toggle(row.id)}>
            {#if saving === row.id}<Spinner size={13} />{:else}<Icon name={row.icon} size={13} />{/if}
            <span class="hl-picker-label">{row.label}</span>
            <span class="hl-picker-value">{row.value}</span>
            {#if waits(row.field)}<span class="hl-pending-mark" role="img" aria-label="applies from the next prompt"><Icon name="clock" size={11} /></span>{/if}
            <Icon name="chevron-right" size={12} />
          </button>
        {/each}
      {/if}
    </div>
  {/if}

  {#if canApplyNow}
    <!-- One pill for everything that waits: the count and the action, no words to grow with it. -->
    <Button size="sm" class="hl-apply-pending" title={applyTitle ?? undefined} aria-label={applyAria ?? undefined}
      onclick={() => void store.applyPendingConfigNow()}>
      <Icon name="clock" size={11} /><span class="hl-apply-pending-count">{applyCount}</span><Icon name="play" size={11} />
    </Button>
  {/if}
</div>

<style>
  .hl-set-btn { display: inline-flex; align-items: center; gap: 7px; min-width: 0; max-width: 100%; min-height: var(--ctl-md); padding: 3px 8px; border: 1px solid transparent; background: transparent; color: var(--muted); font: var(--type-hint) var(--sans); cursor: pointer; }
  .hl-set-btn:hover, .hl-set-btn.on { background: color-mix(in srgb, var(--text-bright) 8%, transparent); color: var(--text); }
  .hl-set-btn:focus-visible { outline: 1px solid var(--primary); outline-offset: -1px; }
  .hl-set-btn.pending { border-color: color-mix(in srgb, var(--warn) 45%, transparent); color: var(--warn); }
  .hl-set-btn > :global(.hl-ico) { flex: none; }
  .hl-set-text { display: flex; min-width: 0; overflow: hidden; white-space: pre; }
  .hl-set-part { display: flex; flex: none; max-width: 100%; }
  /* The two that can be long give way first, so the short ones after them (permissions above all) stay readable. */
  .hl-set-part.strong { flex: 0 1 auto; min-width: 7ch; }
  .hl-set-part.strong > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--text); }
  /* A narrow composer stacks its readout above the buttons, so the settings have a second line beside them to use. */
  @container (max-width: 560px) {
    .hl-set-text { flex-wrap: wrap; text-align: left; }
  }
  .hl-set-pop { width: 340px; }
  .hl-set-head { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 0 6px; padding: 6px 10px 8px 6px; border-bottom: 1px solid var(--border); }
  .hl-set-head > strong { font-size: var(--type-control); color: var(--text-bright); }
  .hl-set-head > small { grid-column: 2; color: var(--muted); font-size: var(--type-hint); }
  /* Three tabs share a narrow popover: one line, tighter type and padding than the page's tab strips. */
  .hl-picker-tabs { display: flex; flex-wrap: nowrap; gap: 0; margin: 0 0 5px; border-bottom: 1px solid var(--border); }
  .hl-picker-tabs :global(.subtab) { padding: 4px 5px; gap: 3px; font-size: var(--type-hint); border-bottom-width: 2px; }
  .hl-picker-tabs :global(.subtab-count) { min-width: 0; padding: 0 3px; font-size: var(--type-micro); }
  .hl-picker-item.multi { display: flex; align-items: center; }
  .hl-picker-row { display: flex; align-items: stretch; border-bottom: 1px solid var(--border); }
  .hl-picker-row > :global(.hl-picker-item) { flex: 1; min-width: 0; border-bottom: 0; }
  .hl-picker-row :global(.res-actions) { padding: 0 4px; align-items: center; }
  .hl-picker-check { pointer-events: none; margin: 0 8px 0 0; flex: none; accent-color: var(--primary); }
  .hl-picker-manage { border-top: 1px solid var(--border); margin-top: 3px; padding-top: 6px; }
  .hl-picker-pop .hl-picker-item small { display: block; color: var(--muted); font-size: var(--type-hint); line-height: 1.4; margin-top: 1px; }
</style>
