<script lang="ts">
import Input from '../ui/Input.svelte';
import Tab from '../ui/Tab.svelte';
import Button from '../ui/Button.svelte';
import type { AssetOrigin, ConfigField, ModelInfo, SessionMode } from '@howlness/protocol';
import { contextTiers, fmtContext, shortModel } from '../format';
import { PICKER_TABS, countByTab, emptyTabLine, openTab, tabOfOrigin, type PickerTab } from '../pickerTabs';
import { floating } from '../ui/floating';
import { isPendingConfig, pendingApplyAria, pendingApplyCount, pendingApplyTitle } from '../pendingConfig';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import ResourceActions from './ResourceActions.svelte';
import Spinner from './Spinner.svelte';

let { compact = false, answer = false, inline = false }: { compact?: boolean; answer?: boolean; inline?: boolean } = $props();

type Picker = 'preset' | 'model' | 'thinking' | 'context' | 'mode' | 'skills' | 'approvals' | null;
/** Which source tab a picker shows, and which one the user last chose there. */
type OriginTabs = { current: PickerTab; chosen: PickerTab | null };
let open = $state<Picker>(null);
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

/** A picker's tooltip: its own explanation, and what a waiting value means for this turn. */
function pickTitle(field: ConfigField, base: string): string {
  const now = current[field] ? `${base} (now: ${current[field]})` : base;
  return waits(field) ? `${now} · applies from your next prompt, not to the turn that is running` : now;
}

const model = $derived(store.pickerModels.find((item) => `${item.provider}/${item.id}` === store.picks.model) ?? null);
const thinking = $derived(store.picks.thinking || 'high');
/** Copilot's `auto` picks the model and its effort itself, and a model without reasoning has no effort to choose. */
const noEffort = $derived(model?.provider === 'copilot' && (model.id === 'auto' || model.reasoning === false));
const mode = $derived(store.picks.mode || 'normal');
const pickerBackend = $derived(store.activeSession?.backend ?? store.backend);
const copilot = $derived(pickerBackend === 'copilot');
const keyProblem = $derived(pickerBackend === 'deepseek' ? store.app?.deepseekKeyProblem ?? null : store.app?.openrouterKeyProblem ?? null);
const contextOptions = $derived(store.activeSession
  ? store.activeSession.contextOptions ?? []
  : [{ value: 'default' as const, name: 'Default' }, { value: 'long_context' as const, name: 'Long' }]);
const contextLimits = $derived(contextTiers(model?.contextWindow));
const contextLabel = $derived(copilot
  ? contextOptions.find((item) => item.value === store.picks.contextTier)?.name ?? 'Default'
  : store.picks.contextLimit ? fmtContext(store.picks.contextLimit) : 'Model max');

const MODES: Array<{ id: SessionMode; hint: string }> = [
  { id: 'autopilot', hint: 'Keeps going until the goal is done; asks only when it truly cannot continue.' },
  { id: 'normal', hint: 'Asks when a choice really matters; decides small things itself.' },
  { id: 'grill', hint: 'Adversarial: thinks harder about each decision and asks whenever something is unclear.' },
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
  const rank: Record<AssetOrigin, number> = { project: 0, user: 1, copilot: 2, builtin: 3 };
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
  return origin === 'project' ? 'this folder' : origin === 'user' ? 'my library' : origin === 'copilot' ? 'copilot cli' : 'howlness';
}

const thinkingLevels = $derived.by(() => {
  if (model?.thinkingLevels?.length) return model.thinkingLevels;
  return ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
});

function toggle(next: Picker) {
  open = open === next ? null : next;
  search = '';
  if (open === 'preset') presetTabs.current = openTab(presetCounts, preset?.origin, presetTabs.chosen);
  if (open === 'skills') skillTabs.current = openTab(skillCounts, pickedSkillOrigin, skillTabs.chosen);
}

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
  if (!keepOpen) open = null;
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
const approvalModes = [
  { mode: 'all' as const, label: 'Allow all', icon: 'shield-alert' as const, hint: 'Runs every tool without asking. Deny patterns and secret paths still apply.' },
  { mode: 'safe' as const, label: 'Allow reads', icon: 'shield-check' as const, hint: 'File reads and searches run freely; writes and shell commands ask first.' },
  { mode: 'ask' as const, label: 'Always ask', icon: 'message-circle-question' as const, hint: 'Every tool call asks before it runs.' },
];
const approvals = $derived(store.picks.approvals ?? store.app?.settings.approvalPolicy?.mode ?? 'safe');
const approvalsLabel = $derived(approvalModes.find((item) => item.mode === approvals) ?? approvalModes[0]);

/** The current value of each picker, for its tooltip: the composer's buttons do not show it until they are opened. */
const current = $derived<Record<string, string>>({
  preset: preset?.name ?? 'Default',
  model: model ? shortModel(model.id) : (store.picks.model ?? 'default'),
  effort: noEffort ? 'auto' : thinking,
  context: contextLabel,
  mode,
  skills: store.picks.skills.length ? store.picks.skills.join(', ') : 'auto',
  approvals: approvalsLabel.label,
});
async function chooseModel(item: ModelInfo) {
  await apply('model', 'model', `${item.provider}/${item.id}`);
}
</script>

{#snippet pendingMark(field: ConfigField)}
  {#if waits(field)}
    <span class="hl-pending-mark" aria-label="applies from the next prompt"><Icon name="clock" size={9} /></span>
  {/if}
{/snippet}

<svelte:window onclick={(event) => {
  const target = event.target as HTMLElement | null;
  if (open && target && !target.closest('.hl-picker, .hl-picker-pop')) open = null;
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

<div class="hl-pickers" class:compact class:inline>
  <!-- A hidden preset (the Workspace Master) is implicit to its session: nothing to choose, so no picker. -->
  {#if store.presets.length > 0 && !preset?.hidden}
    <div class="hl-picker">
      <button type="button" class="hl-picker-btn" class:on={open === 'preset'} class:pending={waits('preset')} title={pickTitle('preset', 'Persona: the system prompt and tools the agent starts with')} onclick={() => toggle('preset')}>
        {#if saving === 'preset'}<Spinner size={11} />{:else}<Icon name="bot" size={13} />{/if}
        <span class="hl-picker-label">persona</span><span class="hl-picker-value">{preset?.name ?? 'Default'}</span>
        {@render pendingMark('preset')}
        <span class="hl-picker-caret"><Icon name="chevron-down" size={11} /></span>
      </button>
      {#if open === 'preset'}
        <div class="hl-picker-pop" role="menu" use:floating>
          <Input placeholder="Filter personas" value={search} oninput={(event) => (search = event.currentTarget.value)} class="hl-picker-search" />
          {@render originTabs('preset', presetCounts, presetTabs.current)}
          {#each presetItems as item (item.id)}
            <div class="hl-picker-row">
              <button type="button" class="hl-picker-item" class:on={item.id === store.picks.presetId} role="menuitem"
                title={`${originLabel(item.origin)}${item.description ? ` · ${item.description}` : ''}`}
                onclick={() => apply('preset', 'presetId', item.id)}>
                <span>{item.name}</span>
              </button>
              <ResourceActions resource={{ kind: 'agent', name: item.id, cwd: store.cwd ?? '', scopeId: store.scopeId }} folder={item.origin !== 'builtin'} />
            </div>
          {/each}
          {#if presetCounts[presetTabs.current] === 0}
            <div class="hl-picker-item"><small>{emptyTabLine('agents', presetTabs.current)}</small></div>
          {:else if presetItems.length === 0}
            <div class="hl-picker-item"><small>No personas match.</small></div>
          {/if}
          <button type="button" class="hl-picker-item hl-picker-manage" title="Install from GitHub, edit, revert." onclick={() => { open = null; store.openCustomize('agents'); }}>
            <span><Icon name="settings" size={12} /> Manage skills & agents</span>
          </button>
        </div>
      {/if}
    </div>
  {/if}

  <div class="hl-picker hl-picker-model">
    <button type="button" class="hl-picker-btn" class:on={open === 'model'} class:pending={waits('model')} title={pickTitle('model', 'Model: the one this session runs on')} onclick={() => toggle('model')}>
      {#if saving === 'model'}<Spinner size={11} />{:else}<Icon name="cpu" size={13} />{/if}
      <span class="hl-picker-label">model</span><span class="hl-picker-value">{model ? shortModel(model.id) : (store.picks.model ?? 'default')}</span>
      {@render pendingMark('model')}
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if open === 'model'}
      <div class="hl-picker-pop" role="menu" use:floating>
        <Input placeholder="Search models" value={search} oninput={(event) => (search = event.currentTarget.value)} class="hl-picker-search" />
        {#if store.picks.model && !store.pickerModels.some((item) => `${item.provider}/${item.id}` === store.picks.model)}
          <div class="hl-picker-item"><small>This session runs on {shortModel(store.picks.model)}, which Settings › Setup › Agentic Backend does not allow: it keeps running there, and this list only offers the allowed models.</small></div>
        {/if}
        {#each models as item (`${item.provider}/${item.id}`)}
          <button type="button" class="hl-picker-item" class:on={`${item.provider}/${item.id}` === store.picks.model} role="menuitem"
            onclick={() => chooseModel(item)}>
            <span>{item.name}</span>
            <small>{item.id}{item.contextWindow ? ` · ${fmtContext(item.contextWindow)} ctx` : ''}{item.pricing ? ` · $${item.pricing.input}/M in` : ''}{item.copilotUsage ? ` · ${item.copilotUsage}` : ''}</small>
          </button>
        {/each}
        {#if models.length === 0}<div class="hl-picker-item"><small>{keyProblem?.text ?? 'No models. Finish the backend setup in Settings, or allow a model in Settings › Setup › Agentic Backend.'}</small></div>{/if}
      </div>
    {/if}
  </div>

  <div class="hl-picker hl-picker-effort">
    <button type="button" class="hl-picker-btn" class:on={open === 'thinking'} class:pending={waits('effort')} disabled={noEffort} title={noEffort ? 'This model has no reasoning effort to choose (Copilot picks it itself)' : pickTitle('effort', 'Reasoning effort')} onclick={() => toggle('thinking')}>
      {#if saving === 'thinking'}<Spinner size={11} />{:else}<Icon name="gauge" size={13} />{/if}
      <span class="hl-picker-label">effort</span><span class="hl-picker-value">{noEffort ? 'auto' : thinking}</span>
      {@render pendingMark('effort')}
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if open === 'thinking'}
      <div class="hl-picker-pop" role="menu" use:floating>
        {#each thinkingLevels as level (level)}
          <button type="button" class="hl-picker-item" class:on={level === thinking} role="menuitem"
            onclick={() => apply('thinking', 'thinking', level)}>
            <span>{level}</span>
          </button>
        {/each}
      </div>
    {/if}
  </div>

  <div class="hl-picker">
    <button type="button" class="hl-picker-btn" class:on={open === 'context'} class:pending={waits('context')} title={pickTitle('context', copilot ? 'Context size: choices supported by Copilot CLI' : 'Context size: token limit before automatic compaction')}
      disabled={saving === 'context'} onclick={() => toggle('context')}>
      {#if saving === 'context'}<Spinner size={11} />{:else}<Icon name="layers" size={13} />{/if}
      <span class="hl-picker-label">context</span><span class="hl-picker-value">{contextLabel}</span>
      {@render pendingMark('context')}
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if open === 'context'}
      <div class="hl-picker-pop" role="menu" use:floating>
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
      </div>
    {/if}
  </div>

  <div class="hl-picker hl-picker-mode">
    <button type="button" class="hl-picker-btn" class:on={open === 'mode'} class:pending={waits('mode')} title={pickTitle('mode', 'Mode: how freely the agent works before asking you')} onclick={() => toggle('mode')}>
      {#if saving === 'mode'}<Spinner size={11} />{:else}<Icon name="sliders" size={13} />{/if}
      <span class="hl-picker-label">mode</span><span class="hl-picker-value">{mode}</span>
      {@render pendingMark('mode')}
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if open === 'mode'}
      <div class="hl-picker-pop" role="menu" use:floating>
        {#each MODES as item (item.id)}
          <button type="button" class="hl-picker-item" class:on={item.id === mode} role="menuitem" title={item.hint}
            onclick={() => apply('mode', 'mode', item.id)}>
            <span>{item.id}</span>
            <small>{item.hint}</small>
          </button>
        {/each}
      </div>
    {/if}
  </div>

  <div class="hl-picker hl-picker-skills">
    <button type="button" class="hl-picker-btn" class:on={open === 'skills'} class:pending={waits('skills')} title={pickTitle('skills', 'Skills forced for this session; automatic lets the model choose')} onclick={() => toggle('skills')}>
      {#if saving === 'skills'}<Spinner size={11} />{:else}<Icon name="sparkles" size={13} />{/if}
      <span class="hl-picker-label">skills</span><span class="hl-picker-value">{store.picks.skills.length ? store.picks.skills.join(', ') : 'auto'}</span>
      {@render pendingMark('skills')}
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if open === 'skills'}
      <div class="hl-picker-pop" role="menu" use:floating>
        {#if store.skills.length > 8}
          <Input placeholder="Filter skills" value={search} oninput={(event) => (search = event.currentTarget.value)} class="hl-picker-search" />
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
            <ResourceActions resource={{ kind: 'skill', name: skill.name, cwd: store.cwd ?? '', scopeId: store.scopeId }} />
          </div>
        {/each}
        {#if skillsNote}
          <div class="hl-picker-item"><small>{skillsNote}</small></div>
        {/if}
        <button type="button" class="hl-picker-item hl-picker-manage" title="Install from GitHub, edit, revert." onclick={() => { open = null; store.openCustomize('skills'); }}>
          <span><Icon name="settings" size={12} /> Manage skills & agents</span>
        </button>
      </div>
    {/if}
  </div>

  <div class="hl-picker hl-picker-end">
    <button type="button" class="hl-picker-btn" class:on={open === 'approvals'} class:pending={waits('approvals')} title={pickTitle('approvals', `Tool permissions: ${approvalsLabel.hint}${store.picks.approvals ? '' : ' (the global setting from Settings)'}`)} onclick={() => toggle('approvals')}>
      {#if saving === 'approvals'}<Spinner size={11} />{:else}<Icon name={approvalsLabel.icon} size={13} />{/if}
      <span class="hl-picker-label">perm</span><span class="hl-picker-value">{approvalsLabel.label}</span>
      {@render pendingMark('approvals')}
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if open === 'approvals'}
      <div class="hl-picker-pop hl-picker-pop-end" role="menu" use:floating>
        {#each approvalModes as item (item.mode)}
          <button type="button" class="hl-picker-item" class:on={item.mode === approvals} role="menuitem"
            title={item.hint}
            onclick={() => apply('approvals', 'approvals', item.mode)}>
            <span><Icon name={item.icon} size={12} /> {item.label}</span>
            <small>{item.hint}</small>
          </button>
        {/each}
      </div>
    {/if}
  </div>

  {#if canApplyNow}
    <!-- One pill for everything that waits: the count and the action, no words to grow with it. -->
    <Button size="sm" class="hl-apply-pending" title={applyTitle ?? undefined} aria-label={applyAria ?? undefined}
      onclick={() => void store.applyPendingConfigNow()}>
      <Icon name="clock" size={11} /><span class="hl-apply-pending-count">{applyCount}</span><Icon name="play" size={11} />
    </Button>
  {/if}
</div>

<style>
  .hl-picker-btn.on { border-color: var(--primary); color: var(--text); }
  .hl-picker-caret { display: inline-flex; align-items: center; color: var(--faint); margin-left: 1px; }
  .hl-picker-btn:hover .hl-picker-caret { color: var(--muted); }
  .hl-pickers.compact .hl-picker-btn { font-size: 11.5px; padding: 3px 8px; min-height: 34px; column-gap: 6px; max-width: min(200px, 100cqw); }
  /* In the composer the pickers share the action row with attach, secrets and Send; they keep the two-line
     look and wrap onto a further line when the panel is narrow. */
  .hl-pickers.inline { min-width: 0; }
  /* Pickers keep their natural width (never stretched to fill the row) and shrink or wrap only when the panel is narrow. */
  .hl-pickers.inline .hl-picker { min-width: 0; flex: 0 1 auto; }
  .hl-pickers.inline .hl-picker-btn { min-width: 80px; max-width: 136px; }
  /* Space in the action row is tight; the two-line button already reads as a control without its caret. */
  .hl-pickers.inline :global(.hl-picker-caret) { display: none; }
  /* In the composer a picker has no outline: its icon, its name over the chosen value, and a fill on hover. As the
     composer narrows the value goes first (it stays in the tooltip and the open menu), then the name. */
  .hl-pickers.inline { gap: 0; }
  .hl-pickers.inline.compact .hl-picker-btn { grid-template-columns: auto minmax(0, 1fr); grid-template-areas: "ico label" "ico value"; column-gap: 6px; min-height: 34px; min-width: 0; max-width: 128px; padding: 3px 7px; border-color: transparent; background: transparent; }
  .hl-pickers.inline.compact .hl-picker-btn:hover, .hl-pickers.inline.compact .hl-picker-btn.on { background: color-mix(in srgb, var(--text-bright) 8%, transparent); border-color: transparent; }
  .hl-pickers.inline.compact .hl-picker-btn.pending { border-color: color-mix(in srgb, var(--warn) 45%, transparent); }
  /* The values are the point of these buttons: only a really narrow composer drops them. */
  @container (max-width: 700px) {
    .hl-pickers.inline.compact .hl-picker-btn { grid-template-areas: "ico label"; grid-template-columns: auto auto; min-height: 28px; }
    .hl-pickers.inline.compact .hl-picker-label { font-size: 11.5px; color: var(--muted); }
    .hl-pickers.inline.compact .hl-picker-value { display: none; }
  }
  @container (max-width: 560px) {
    .hl-pickers.inline.compact .hl-picker-label { display: none; }
    .hl-pickers.inline.compact .hl-picker-btn { padding: 3px 8px; }
  }
  /* Three tabs share a narrow popover: one line, tighter type and padding than the page's tab strips. */
  .hl-picker-tabs { display: flex; flex-wrap: nowrap; gap: 0; margin: 0 0 5px; border-bottom: 1px solid var(--border); }
  .hl-picker-tabs :global(.subtab) { padding: 4px 5px; gap: 3px; font-size: 11px; border-bottom-width: 2px; }
  .hl-picker-tabs :global(.subtab-count) { min-width: 0; padding: 0 3px; font-size: 10px; }
  .hl-picker-item.multi { display: flex; align-items: center; }
  .hl-picker-row { display: flex; align-items: stretch; border-bottom: 1px solid var(--border); }
  .hl-picker-row > :global(.hl-picker-item) { flex: 1; min-width: 0; border-bottom: 0; }
  .hl-picker-row :global(.res-actions) { padding: 0 4px; align-items: center; }
  .hl-picker-check { pointer-events: none; margin: 0 8px 0 0; flex: none; accent-color: var(--primary); }
  .hl-picker-manage { border-top: 1px solid var(--border); margin-top: 3px; padding-top: 6px; }
  .hl-picker-pop .hl-picker-item small { display: block; color: var(--muted); font-size: 10.5px; line-height: 1.4; margin-top: 1px; }
</style>
