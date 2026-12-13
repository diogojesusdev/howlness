<script lang="ts">
import Input from '../ui/Input.svelte';
import Tab from '../ui/Tab.svelte';
import Button from '../ui/Button.svelte';
import type { AssetOrigin, ModelInfo, SessionMode } from '@howlness/protocol';
import { contextTiers, fmtContext, shortModel } from '../format';
import { PICKER_TABS, countByTab, emptyTabLine, openTab, tabOfOrigin, type PickerTab } from '../pickerTabs';
import { isPendingConfig, pendingConfigLabel } from '../pendingConfig';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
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
const pendingConfig = $derived(store.session(store.sessionId)?.pendingConfig ?? []);
const pendingLabel = $derived(pendingConfigLabel(pendingConfig));
const running = $derived(store.session(store.sessionId)?.state === 'running');

const model = $derived(store.pickerModels.find((item) => `${item.provider}/${item.id}` === store.picks.model) ?? null);
const thinking = $derived(store.picks.thinking || 'high');
const mode = $derived(store.picks.mode || 'normal');
const copilot = $derived((store.activeSession?.backend ?? store.backend) === 'copilot');
const contextOptions = $derived(store.activeSession
  ? store.activeSession.contextOptions ?? []
  : [{ value: 'default' as const, name: 'Default' }, { value: 'long_context' as const, name: 'Long' }]);
const contextLimits = $derived(contextTiers(model?.contextWindow));
const contextLabel = $derived(copilot
  ? contextOptions.find((item) => item.value === store.picks.contextTier)?.name ?? 'Default'
  : store.picks.contextLimit ? fmtContext(store.picks.contextLimit) : 'Model max');

const MODES: Array<{ id: SessionMode; hint: string }> = [
  { id: 'autopilot', hint: 'Keeps going until the goal is done; asks only when it truly cannot continue.' },
  { id: 'normal', hint: 'The default behaviour.' },
  { id: 'grill', hint: 'Adversarial: thinks harder about each decision and asks whenever something is unclear.' },
];

const models = $derived.by(() => {
  const query = search.trim().toLowerCase();
  const list = store.pickerModels.filter((item) => !query || `${item.id} ${item.name}`.toLowerCase().includes(query));
  return list.slice(0, 80);
});

const listedPresets = $derived(store.presets.filter((item) => !item.hidden && (!item.disabled || item.id === store.picks.presetId)));
const presetCounts = $derived(countByTab(listedPresets));
const presetItems = $derived(listedPresets.filter((item) => tabOfOrigin(item.origin) === presetTabs.current));

const listedSkills = $derived.by(() => {
  const rank: Record<AssetOrigin, number> = { project: 0, user: 1, copilot: 2, builtin: 3 };
  return store.skills
    .filter((skill) => !skill.disabled)
    .sort((a, b) => (rank[a.origin] - rank[b.origin]) || a.name.localeCompare(b.name));
});
const skillCounts = $derived(countByTab(listedSkills));
/** The first picked skill's source is the tab the skills picker opens on. */
const pickedSkillOrigin = $derived(store.skills.find((skill) => skill.name === store.picks.skills[0])?.origin ?? null);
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

function fitPicker(node: HTMLElement) {
  function fit() {
    node.style.translate = '';
    const rect = node.getBoundingClientRect();
    const offset = rect.right > window.innerWidth - 8
      ? window.innerWidth - 8 - rect.right
      : rect.left < 8 ? 8 - rect.left : 0;
    node.style.translate = `${offset}px`;
  }
  fit();
  const container = node.closest('.hl-pickers');
  const observer = new ResizeObserver(fit);
  if (container) observer.observe(container);
  window.addEventListener('resize', fit);
  return { destroy: () => { observer.disconnect(); window.removeEventListener('resize', fit); } };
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
  { mode: 'all' as const, label: 'Allow all', icon: 'shield-alert' as const, hint: 'Runs every tool without asking. Deny patterns, secret paths and read-only folders still apply.' },
  { mode: 'safe' as const, label: 'Allow reads', icon: 'shield-check' as const, hint: 'File reads and searches run freely; writes and shell commands ask first.' },
  { mode: 'ask' as const, label: 'Always ask', icon: 'message-circle-question' as const, hint: 'Every tool call asks before it runs.' },
];
const approvals = $derived(store.picks.approvals ?? store.app?.settings.approvalPolicy?.mode ?? 'safe');
const approvalsLabel = $derived(approvalModes.find((item) => item.mode === approvals) ?? approvalModes[0]);

async function chooseModel(item: ModelInfo) {
  await apply('model', 'model', `${item.provider}/${item.id}`);
}
</script>

{#snippet pendingDot(field: 'mode' | 'preset' | 'skills' | 'approvals' | 'context')}
  {#if isPendingConfig(pendingConfig, field)}
    <span class="hl-pending-dot" title="applies on the next turn" aria-label="applies on the next turn"><Icon name="clock" size={10} /></span>
  {/if}
{/snippet}

<svelte:window onclick={(event) => {
  const target = event.target as HTMLElement | null;
  if (open && target && !target.closest('.hl-picker')) open = null;
}} />

{#snippet originTabs(kind: 'preset' | 'skills', counts: Record<PickerTab, number>, current: PickerTab)}
  <div class="subtabs hl-picker-tabs" role="tablist" aria-label={kind === 'preset' ? 'Agent source' : 'Skill source'}>
    {#each PICKER_TABS as tab (tab.id)}
      <Tab variant="sub" role="tab" selected={current === tab.id} aria-selected={current === tab.id} data-tab={tab.id}
        onclick={() => chooseTab(kind, tab.id)} onkeydown={(event: KeyboardEvent) => tabKey(event, kind)}>
        {tab.label} <span class="subtab-count">{counts[tab.id]}</span>
      </Tab>
    {/each}
  </div>
{/snippet}

<div class="hl-pickers" class:compact class:inline>
  <!-- A hidden preset (the orchestrator) is implicit to its session: nothing to choose, so no picker. -->
  {#if store.presets.length > 0 && !preset?.hidden}
    <div class="hl-picker">
      <button type="button" class="hl-picker-btn" class:on={open === 'preset'} title="Agent preset: the system prompt and tools the agent starts with" onclick={() => toggle('preset')}>
        {#if saving === 'preset'}<Spinner size={11} />{:else}<Icon name="bot" size={13} />{/if}
        <span class="hl-picker-label">agent</span><span class="hl-picker-value">{preset?.name ?? 'Default'}</span>
        {@render pendingDot('preset')}
        <span class="hl-picker-caret"><Icon name="chevron-down" size={11} /></span>
      </button>
      {#if open === 'preset'}
        <div class="hl-picker-pop" role="menu" use:fitPicker>
          {@render originTabs('preset', presetCounts, presetTabs.current)}
          {#each presetItems as item (item.id)}
            <button type="button" class="hl-picker-item" class:on={item.id === store.picks.presetId} role="menuitem"
              title={`${originLabel(item.origin)}${item.description ? ` · ${item.description}` : ''}`}
              onclick={() => apply('preset', 'presetId', item.id)}>
              <span>{item.name}</span>
            </button>
          {/each}
          {#if presetCounts[presetTabs.current] === 0}
            <div class="hl-picker-item"><small>{emptyTabLine('agents', presetTabs.current)}</small></div>
          {/if}
          <button type="button" class="hl-picker-item hl-picker-manage" title="Install from GitHub, edit, revert." onclick={() => { open = null; store.tab = 'settings'; }}>
            <span><Icon name="settings" size={12} /> Manage skills & agents</span>
          </button>
        </div>
      {/if}
    </div>
  {/if}

  <div class="hl-picker hl-picker-model">
    <button type="button" class="hl-picker-btn" class:on={open === 'model'} title={pendingModel ? 'Model: this one applies from your next prompt, the running turn stays on the old one' : 'Model'} onclick={() => toggle('model')}>
      {#if saving === 'model'}<Spinner size={11} />{:else}<Icon name="cpu" size={13} />{/if}
      <span class="hl-picker-label">model</span><span class="hl-picker-value">{model ? shortModel(model.id) : (store.picks.model ?? 'default')}{#if pendingModel} · next prompt{/if}</span>
      {#if pendingModel}<span class="hl-pending-dot" title="applies on the next turn" aria-label="applies on the next turn"><Icon name="clock" size={10} /></span>{/if}
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if pendingModel && store.session(store.sessionId)?.state === 'running'}
      <Button size="sm" icon="play" title="Stop the running turn, switch to this model and continue where it stopped" onclick={() => void store.applyPendingModelNow()}>Apply now</Button>
    {/if}
    {#if open === 'model'}
      <div class="hl-picker-pop" role="menu" use:fitPicker>
        <Input placeholder="Search models" value={search} oninput={(event) => (search = event.currentTarget.value)} class="hl-picker-search" />
        {#each models as item (`${item.provider}/${item.id}`)}
          <button type="button" class="hl-picker-item" class:on={`${item.provider}/${item.id}` === store.picks.model} role="menuitem"
            onclick={() => chooseModel(item)}>
            <span>{item.name}</span>
            <small>{item.id}{item.contextWindow ? ` · ${fmtContext(item.contextWindow)} ctx` : ''}{item.pricing ? ` · $${item.pricing.input}/M in` : ''}{item.copilotUsage ? ` · ${item.copilotUsage}` : ''}</small>
          </button>
        {/each}
        {#if models.length === 0}<div class="hl-picker-item"><small>No models. Finish the backend setup in Settings and reload.</small></div>{/if}
      </div>
    {/if}
  </div>

  <div class="hl-picker">
    <button type="button" class="hl-picker-btn" class:on={open === 'thinking'} title="Reasoning effort" onclick={() => toggle('thinking')}>
      {#if saving === 'thinking'}<Spinner size={11} />{:else}<Icon name="gauge" size={13} />{/if}
      <span class="hl-picker-label">effort</span><span class="hl-picker-value">{thinking}</span>
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if open === 'thinking'}
      <div class="hl-picker-pop" role="menu" use:fitPicker>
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
    <button type="button" class="hl-picker-btn" class:on={open === 'context'} title={copilot ? 'Context size: choices supported by Copilot CLI' : 'Context size: token limit before automatic compaction'}
      disabled={saving === 'context'} onclick={() => toggle('context')}>
      {#if saving === 'context'}<Spinner size={11} />{:else}<Icon name="layers" size={13} />{/if}
      <span class="hl-picker-label">context</span><span class="hl-picker-value">{contextLabel}</span>
      {@render pendingDot('context')}
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if open === 'context'}
      <div class="hl-picker-pop" role="menu" use:fitPicker>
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

  <div class="hl-picker">
    <button type="button" class="hl-picker-btn" class:on={open === 'mode'} title="Mode: how freely the agent works before asking you" onclick={() => toggle('mode')}>
      {#if saving === 'mode'}<Spinner size={11} />{:else}<Icon name="sliders" size={13} />{/if}
      <span class="hl-picker-label">mode</span><span class="hl-picker-value">{mode}</span>
      {@render pendingDot('mode')}
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if open === 'mode'}
      <div class="hl-picker-pop" role="menu" use:fitPicker>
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

  <div class="hl-picker">
    <button type="button" class="hl-picker-btn" class:on={open === 'skills'} title="Skills forced for this session; automatic lets the model choose" onclick={() => toggle('skills')}>
      {#if saving === 'skills'}<Spinner size={11} />{:else}<Icon name="sparkles" size={13} />{/if}
      <span class="hl-picker-label">skills</span><span class="hl-picker-value">{store.picks.skills.length ? store.picks.skills.join(', ') : 'auto'}</span>
      {@render pendingDot('skills')}
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if open === 'skills'}
      <div class="hl-picker-pop" role="menu" use:fitPicker>
        {#if store.skills.length > 8}
          <Input placeholder="Filter skills" value={search} oninput={(event) => (search = event.currentTarget.value)} class="hl-picker-search" />
        {/if}
        <button type="button" class="hl-picker-item multi" title="PI picks the skill from its name and description." onclick={() => apply('skills', 'skills', [], true)}>
          <input type="checkbox" class="hl-picker-check" checked={store.picks.skills.length === 0} tabindex="-1" aria-hidden="true" />
          <span>Automatic</span>
        </button>
        {@render originTabs('skills', skillCounts, skillTabs.current)}
        {#each skills as skill (skill.path)}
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
        {/each}
        {#if skillsNote}
          <div class="hl-picker-item"><small>{skillsNote}</small></div>
        {/if}
        <button type="button" class="hl-picker-item hl-picker-manage" title="Install from GitHub, edit, revert." onclick={() => { open = null; store.tab = 'settings'; }}>
          <span><Icon name="settings" size={12} /> Manage skills & agents</span>
        </button>
      </div>
    {/if}
  </div>

  <div class="hl-picker hl-picker-end">
    <button type="button" class="hl-picker-btn" class:on={open === 'approvals'} title={`Tool permissions: ${approvalsLabel.hint}${store.picks.approvals ? '' : ' (the global setting from Settings)'}`} onclick={() => toggle('approvals')}>
      {#if saving === 'approvals'}<Spinner size={11} />{:else}<Icon name={approvalsLabel.icon} size={13} />{/if}
      <span class="hl-picker-label">perm</span><span class="hl-picker-value">{approvalsLabel.label}</span>
      {@render pendingDot('approvals')}
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if open === 'approvals'}
      <div class="hl-picker-pop hl-picker-pop-end" role="menu" use:fitPicker>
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

  {#if pendingLabel && running}
    <div class="hl-pending-config" title="Picked while this turn is running: they apply from the next turn, or now with Apply now">
      <span class="hl-pending-chip"><Icon name="clock" size={10} />{pendingLabel}</span>
      <Button size="sm" icon="play" title="Stop the running turn, apply these settings and continue where it stopped" onclick={() => void store.applyPendingConfigNow()}>Apply now</Button>
    </div>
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
  .hl-pickers.inline .hl-picker-btn { min-width: 100px; max-width: 220px; }
  /* Space in the action row is tight; the two-line button already reads as a control without its caret. */
  .hl-pickers.inline :global(.hl-picker-caret) { display: none; }
  .hl-pickers.inline.compact .hl-picker-btn { grid-template-columns: auto minmax(0, 1fr); grid-template-areas: "ico label" "ico value"; padding: 3px 7px; }
  /* Three tabs share a narrow popover: one line, tighter type and padding than the page's tab strips. */
  .hl-picker-tabs { display: flex; flex-wrap: nowrap; gap: 0; margin: 0 0 5px; border-bottom: 1px solid var(--border); }
  .hl-picker-tabs :global(.subtab) { padding: 4px 5px; gap: 3px; font-size: 11px; border-bottom-width: 2px; }
  .hl-picker-tabs :global(.subtab-count) { min-width: 0; padding: 0 3px; font-size: 10px; }
  .hl-picker-item.multi { display: flex; align-items: center; }
  .hl-picker-check { pointer-events: none; margin: 0 8px 0 0; flex: none; accent-color: var(--primary); }
  .hl-picker-manage { border-top: 1px solid var(--border); margin-top: 3px; padding-top: 6px; }
  .hl-picker-pop .hl-picker-item small { display: block; color: var(--muted); font-size: 10.5px; line-height: 1.4; margin-top: 1px; }
  /* A pick made mid-turn waits for the next one: a small clock, never a second line of text. */
  .hl-pending-dot { display: inline-flex; align-items: center; color: var(--warn); margin-left: 1px; }
  .hl-picker-btn:has(.hl-pending-dot) { border-color: color-mix(in srgb, var(--warn) 45%, var(--border)); }
  .hl-pending-config { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
  .hl-pending-chip { display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px; border: 1px solid color-mix(in srgb, var(--warn) 45%, var(--border)); border-radius: 999px; color: var(--warn); font-size: 10.5px; white-space: nowrap; }
</style>
