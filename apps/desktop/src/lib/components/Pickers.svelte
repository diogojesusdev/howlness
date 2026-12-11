<script lang="ts">
import type { AssetOrigin, ModelInfo, SessionMode } from '@howlness/protocol';
import { shortModel } from '../format';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let { compact = false, answer = false, inline = false }: { compact?: boolean; answer?: boolean; inline?: boolean } = $props();

type Picker = 'preset' | 'model' | 'thinking' | 'context' | 'mode' | 'skills' | 'approvals' | null;
let open = $state<Picker>(null);
let search = $state('');
/** The picker whose change is being saved on the session. */
let saving = $state<Picker>(null);

const preset = $derived(store.presets.find((item) => item.id === store.picks.presetId) ?? store.presets[0] ?? null);
const model = $derived(store.pickerModels.find((item) => `${item.provider}/${item.id}` === store.picks.model) ?? null);
const thinking = $derived(store.picks.thinking || 'high');
const mode = $derived(store.picks.mode || 'normal');
const copilot = $derived((store.activeSession?.backend ?? store.backend) === 'copilot');
const contextOptions = $derived(store.activeSession
  ? store.activeSession.contextOptions ?? []
  : [{ value: 'default' as const, name: 'Default' }, { value: 'long_context' as const, name: 'Long' }]);
const contextLimits = $derived(model?.contextWindow
  ? [...new Set([32_000, 64_000, 128_000, 200_000, 256_000, 512_000, 1_000_000, model.contextWindow])]
    .filter((size) => size <= model.contextWindow!).sort((a, b) => a - b)
  : []);
const contextLabel = $derived(copilot
  ? contextOptions.find((item) => item.value === store.picks.contextTier)?.name ?? 'Default'
  : store.picks.contextLimit ? `${Math.round(store.picks.contextLimit / 1000)}k` : 'Model max');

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

const skills = $derived.by(() => {
  const query = search.trim().toLowerCase();
  const rank: Record<AssetOrigin, number> = { project: 0, user: 1, copilot: 2, builtin: 3 };
  return store.skills
    .filter((skill) => !skill.disabled)
    .filter((skill) => !query || `${skill.name} ${skill.description} ${skill.source}`.toLowerCase().includes(query))
    .sort((a, b) => (rank[a.origin] - rank[b.origin]) || a.name.localeCompare(b.name));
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
}

function fitPicker(node: HTMLElement) {
  function fit() {
    node.style.translate = '';
    // The composer's pickers are a one-line strip that scrolls when the panel is narrow, and a scroll box
    // clips its children. There the popover is placed against the window instead of the button.
    const inStrip = !!node.closest('.hl-pickers.inline');
    node.style.position = inStrip ? 'fixed' : '';
    node.style.bottom = inStrip ? 'auto' : '';
    node.style.right = inStrip ? 'auto' : '';
    if (inStrip) { node.style.top = '0px'; node.style.left = '0px'; }
    const rect = node.getBoundingClientRect();
    if (inStrip) {
      const trigger = node.parentElement!.getBoundingClientRect();
      const margin = 8;
      const above = trigger.top - 4 - rect.height;
      const top = above >= margin ? above : Math.min(trigger.bottom + 4, window.innerHeight - margin - rect.height);
      // The trigger may sit half outside the scrolling strip: keep the popover beside it, never off-screen.
      const left = Math.max(margin, Math.min(trigger.left, window.innerWidth - margin - rect.width));
      node.style.top = `${Math.round(top)}px`;
      node.style.left = `${Math.round(left)}px`;
      return;
    }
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
  // Capture-phase: the picker strip and the thread are both scroll containers.
  window.addEventListener('scroll', fit, true);
  return { destroy: () => { observer.disconnect(); window.removeEventListener('resize', fit); window.removeEventListener('scroll', fit, true); } };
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
 * The tool-approval mode of this session. "Allow all" is the default because this is
 * a single-user desktop app whose agent is meant to get on with the work; the two
 * stricter modes are there when the session is about to touch something delicate.
 * Read-only review sessions and the My Notes guard stay enforced either way.
 */
const approvalModes = [
  { mode: 'all' as const, label: 'Allow all', icon: 'shield-alert' as const, hint: 'Runs every tool without asking. Deny patterns and read-only folders still apply.' },
  { mode: 'safe' as const, label: 'Allow reads', icon: 'shield-check' as const, hint: 'File reads and searches run freely; writes and shell commands ask first.' },
  { mode: 'ask' as const, label: 'Always ask', icon: 'message-circle-question' as const, hint: 'Every tool call asks before it runs.' },
];
const approvals = $derived(store.picks.approvals ?? 'all');
const approvalsLabel = $derived(approvalModes.find((item) => item.mode === approvals) ?? approvalModes[0]);

async function chooseModel(item: ModelInfo) {
  await apply('model', 'model', `${item.provider}/${item.id}`);
}
</script>

<svelte:window onclick={(event) => {
  const target = event.target as HTMLElement | null;
  if (open && target && !target.closest('.hl-picker')) open = null;
}} />

<div class="hl-pickers" class:compact class:inline>
  <!-- A hidden preset (the orchestrator) is implicit to its session: nothing to choose, so no picker. -->
  {#if store.presets.length > 0 && !preset?.hidden}
    <div class="hl-picker">
      <button type="button" class="hl-picker-btn" class:on={open === 'preset'} title="Agent preset: the system prompt and tools the agent starts with" onclick={() => toggle('preset')}>
        {#if saving === 'preset'}<Spinner size={11} />{:else}<Icon name="bot" size={13} />{/if}
        <span class="hl-picker-label">agent</span><span class="hl-picker-value">{preset?.name ?? 'Default'}</span>
        <span class="hl-picker-caret"><Icon name="chevron-down" size={11} /></span>
      </button>
      {#if open === 'preset'}
        <div class="hl-picker-pop" role="menu" use:fitPicker>
          {#each store.presets.filter((item) => !item.hidden && (!item.disabled || item.id === store.picks.presetId)) as item (item.id)}
            <button type="button" class="hl-picker-item" class:on={item.id === store.picks.presetId} role="menuitem"
              title={`${originLabel(item.origin)}${item.description ? ` · ${item.description}` : ''}`}
              onclick={() => apply('preset', 'presetId', item.id)}>
              <span>{item.name}</span>
            </button>
          {/each}
          <button type="button" class="hl-picker-item hl-picker-manage" title="Install from GitHub, edit, revert." onclick={() => { open = null; store.tab = 'settings'; }}>
            <span><Icon name="settings" size={12} /> Manage skills & agents</span>
          </button>
        </div>
      {/if}
    </div>
  {/if}

  <div class="hl-picker">
    <button type="button" class="hl-picker-btn" class:on={open === 'model'} title="Model" onclick={() => toggle('model')}>
      {#if saving === 'model'}<Spinner size={11} />{:else}<Icon name="cpu" size={13} />{/if}
      <span class="hl-picker-label">model</span><span class="hl-picker-value">{model ? shortModel(model.id) : (store.picks.model ?? 'default')}</span>
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if open === 'model'}
      <div class="hl-picker-pop" role="menu" use:fitPicker>
        <input class="hl-picker-search" placeholder="Search models" value={search} oninput={(event) => (search = event.currentTarget.value)} />
        {#each models as item (`${item.provider}/${item.id}`)}
          <button type="button" class="hl-picker-item" class:on={`${item.provider}/${item.id}` === store.picks.model} role="menuitem"
            onclick={() => chooseModel(item)}>
            <span>{item.name}</span>
            <small>{item.id}{item.contextWindow ? ` · ${Math.round(item.contextWindow / 1000)}k ctx` : ''}{item.pricing ? ` · $${item.pricing.input}/M in` : ''}{item.copilotUsage ? ` · ${item.copilotUsage}` : ''}</small>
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
      disabled={store.activeSession?.state === 'running' || saving === 'context'} onclick={() => toggle('context')}>
      {#if saving === 'context'}<Spinner size={11} />{:else}<Icon name="layers" size={13} />{/if}
      <span class="hl-picker-label">context</span><span class="hl-picker-value">{contextLabel}</span>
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
            <span>Model maximum{model?.contextWindow ? ` · ${Math.round(model.contextWindow / 1000)}k tokens` : ''}</span>
          </button>
          {#each contextLimits as size (size)}
            <button type="button" class="hl-picker-item" class:on={size === store.picks.contextLimit} role="menuitem"
              onclick={() => apply('context', 'contextLimit', size)}>
              <span>{Math.round(size / 1000)}k tokens</span>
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
      <Icon name="chevron-down" size={11} class="hl-picker-caret" />
    </button>
    {#if open === 'skills'}
      <div class="hl-picker-pop" role="menu" use:fitPicker>
        {#if store.skills.length > 8}
          <input class="hl-picker-search" placeholder="Filter skills" value={search} oninput={(event) => (search = event.currentTarget.value)} />
        {/if}
        <button type="button" class="hl-picker-item multi" title="PI picks the skill from its name and description." onclick={() => apply('skills', 'skills', [], true)}>
          <input type="checkbox" class="hl-picker-check" checked={store.picks.skills.length === 0} tabindex="-1" aria-hidden="true" />
          <span>Automatic</span>
        </button>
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
        {#if skills.length === 0}
          <div class="hl-picker-item"><small>{store.skills.length === 0 ? 'No skills found in this folder.' : 'No skills match.'}</small></div>
        {/if}
        <button type="button" class="hl-picker-item hl-picker-manage" title="Install from GitHub, edit, revert." onclick={() => { open = null; store.tab = 'settings'; }}>
          <span><Icon name="settings" size={12} /> Manage skills & agents</span>
        </button>
      </div>
    {/if}
  </div>

  <div class="hl-picker hl-picker-end">
    <button type="button" class="hl-picker-btn" class:on={open === 'approvals'} title={`Tool permissions: ${approvalsLabel.hint}`} onclick={() => toggle('approvals')}>
      {#if saving === 'approvals'}<Spinner size={11} />{:else}<Icon name={approvalsLabel.icon} size={13} />{/if}
      <span class="hl-picker-label">perm</span><span class="hl-picker-value">{approvalsLabel.label}</span>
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
</div>

<style>
  .hl-picker-btn.on { border-color: var(--primary); color: var(--text); }
  .hl-picker-caret { display: inline-flex; align-items: center; color: var(--faint); margin-left: 1px; }
  .hl-picker-btn:hover .hl-picker-caret { color: var(--muted); }
  .hl-pickers.compact .hl-picker-btn { font-size: 11.5px; padding: 3px 8px; min-height: 34px; column-gap: 6px; max-width: min(200px, 100cqw); }
  /* In the composer the pickers share the action row with attach, secrets and Send: one line of values, with
     the label kept for screen readers only, and the group shrinks and scrolls instead of wrapping. */
  .hl-pickers.inline { flex-wrap: nowrap; min-width: 0; overflow-x: auto; overflow-y: hidden; scrollbar-width: thin; padding-block: 2px; }
  .hl-pickers.inline .hl-picker { flex: 0 0 auto; min-width: 62px; }
  .hl-pickers.inline.compact .hl-picker-btn { grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: "ico value caret"; min-height: 30px; padding: 3px 8px; min-width: 0; }
  .hl-pickers.inline .hl-picker-label { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  /* Too narrow for icons and carets: the values carry the row on their own. The strip's width is its own
     scrollport, so the query has to measure the row that contains it. */
  @container composer-pickers (max-width: 760px) {
    .hl-pickers.inline :global(.hl-picker-btn > svg:first-child) { display: none; }
    .hl-pickers.inline :global(.hl-picker-caret) { display: none; }
    .hl-pickers.inline.compact .hl-picker-btn { grid-template-columns: minmax(0, 1fr); grid-template-areas: "value"; padding: 3px 8px; }
  }
  .hl-picker-item.multi { display: flex; align-items: center; }
  .hl-picker-check { pointer-events: none; margin: 0 8px 0 0; flex: none; accent-color: var(--primary); }
  .hl-picker-manage { border-top: 1px solid var(--border); margin-top: 3px; padding-top: 6px; }
  .hl-picker-pop .hl-picker-item small { display: block; color: var(--muted); font-size: 10.5px; line-height: 1.4; margin-top: 1px; }
</style>
