<script lang="ts" generics="T extends string">
/**
 * The frame of the settings page: which sessions the settings are for, the list of sections, and the open one. Used by
 * the app's Settings and by a workspace's own, so both look and move the same (`settingsNav.ts` holds the sections).
 */
import type { Snippet } from 'svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
import Segmented from '../ui/Segmented.svelte';
import { store } from '../store.svelte';
import { settingsHealth, settingsHealthFor, settingsHealthTip } from '../settingsHealth';
import { toAppSection, toWorkspaceSection, type SettingsNavGroup, type SettingsPageId, type WorkspaceSettingsId } from '../settingsNav';

let { level, groups, section, onpick, changed, saving = false, children }: {
  level: 'app' | 'workspace';
  groups: SettingsNavGroup<T>[];
  section: T;
  onpick: (id: T) => void;
  /** How many entries of a section this workspace changed for itself. */
  changed?: (id: T) => number;
  saving?: boolean;
  children: Snippet;
} = $props();

const scope = $derived(store.scopeId ? store.scope(store.scopeId) : null);
const workspace = $derived(scope && !scope.internal ? scope : null);
const issues = $derived(level === 'app' ? settingsHealth(store.app, store.hosts) : []);

function setLevel(next: 'app' | 'workspace'): void {
  if (next === 'app') store.openSettingsTab(toAppSection(section as unknown as WorkspaceSettingsId));
  else if (workspace) store.openWorkspaceSettings(toWorkspaceSection(section as unknown as SettingsPageId, !!workspace.openspec));
}

function key(event: KeyboardEvent): void {
  const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
  if (!step) return;
  event.preventDefault();
  const all = groups.flatMap((group) => group.items);
  const next = all[(all.findIndex((item) => item.id === section) + step + all.length) % all.length]!;
  onpick(next.id);
  (event.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-section="${next.id}"]`)?.focus();
}
</script>

<div class="set">
  <aside class="set-side">
    <h2 class="set-title">Settings {#if saving}<span class="set-saving" role="status"><Spinner size={11} /> Saving…</span>{/if}</h2>
    {#if workspace}
      <Segmented size="sm" class="set-scope" label="Which sessions these settings are for" value={level} onchange={setLevel} options={[
        { value: 'app', label: 'Every workspace', title: 'The settings every workspace follows' },
        { value: 'workspace', label: workspace.label, title: `What ${workspace.label} does differently` },
      ]} />
    {/if}
    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <div class="set-nav" role="tablist" aria-orientation="vertical" aria-label="Settings sections" onkeydown={key}>
      {#each groups as group (group.label)}
        <div class="set-group" role="presentation">
          <span class="set-group-name" aria-hidden="true">{group.label}</span>
          {#each group.items as item (item.id)}
            {@const mark = item.health ? settingsHealthFor(issues, { section: 'setup', subTab: item.health }) : null}
            {@const own = changed?.(item.id) ?? 0}
            <button type="button" role="tab" class="set-item" class:on={section === item.id} data-section={item.id} aria-selected={section === item.id}
              tabindex={section === item.id ? 0 : -1} data-tip={mark ? settingsHealthTip(mark.issues) : undefined} data-tip-immediate={mark ? '' : undefined} onclick={() => onpick(item.id)}>
              <Icon name={item.icon} size={14} /><span class="set-item-name">{item.label}</span>
              {#if mark}<span class={`settings-health-mark ${mark.severity}`} aria-hidden="true"><Icon name={mark.severity === 'error' ? 'triangle-alert' : 'circle-alert'} size={12} /></span>{/if}
              {#if own}<span class="set-own" data-tip={`${own} changed in this workspace`}>{own}</span>{/if}
            </button>
          {/each}
        </div>
      {/each}
    </div>
  </aside>
  <div class="set-body hl-scroll">
    <div class="set-page">{@render children()}</div>
  </div>
</div>

<style>
  /* The side list is as wide as its words: it grows with the text size picked in Settings → App. */
  .set { display: grid; grid-template-columns: minmax(232px, max-content) minmax(0, 1fr); height: 100%; min-height: 0; }
  .set-side { display: flex; flex-direction: column; gap: 10px; min-height: 0; padding: 14px 10px; overflow-y: auto; border-right: 1px solid var(--border); }
  .set-title { display: flex; align-items: center; gap: 10px; margin: 0; padding: 0 8px; font-size: var(--type-section); font-weight: 600; color: var(--text-bright); }
  .set-saving { display: inline-flex; align-items: center; gap: 5px; color: var(--muted); font-size: var(--type-hint); font-weight: 400; }
  .set-side :global(.set-scope) { display: flex; }
  .set-side :global(.set-scope > button) { flex: 1 1 auto; min-width: 0; max-width: 180px; overflow: hidden; text-overflow: ellipsis; }
  .set-nav { display: grid; gap: 12px; }
  .set-group { display: grid; }
  .set-group-name { padding: 0 8px 3px; color: var(--faint); font-size: var(--type-hint); }
  .set-item { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 28px; padding: 3px 8px; border: 0; background: transparent; color: var(--text); font: inherit; font-size: var(--type-control); text-align: left; cursor: pointer; }
  .set-item > :global(.hl-ico) { color: var(--muted); }
  .set-item:hover { background: color-mix(in srgb, var(--text-bright) 6%, transparent); }
  .set-item.on { background: color-mix(in srgb, var(--primary) 16%, transparent); color: var(--text-bright); }
  .set-item.on > :global(.hl-ico) { color: var(--primary); }
  .set-item:focus-visible { outline: 1px solid var(--primary); outline-offset: -1px; }
  .set-item-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .set-own { min-width: 16px; padding: 0 5px; background: color-mix(in srgb, var(--info) 18%, transparent); color: var(--info); font-size: var(--type-micro); text-align: center; font-variant-numeric: tabular-nums; }
  .set-body { min-width: 0; min-height: 0; overflow: auto; }
  .set-page { box-sizing: border-box; display: grid; align-content: start; gap: 12px; width: 100%; max-width: 1080px; padding: 14px 18px 24px; }
  /* A narrow window: the sections become a wrapped row above the page. */
  @media (max-width: 860px) {
    .set-side :global(.set-scope) { max-width: 420px; }
    .set { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
    .set-side { padding: 8px 10px; border-right: 0; border-bottom: 1px solid var(--border); overflow: visible; }
    .set-nav { display: flex; flex-wrap: wrap; gap: 2px; }
    .set-group { display: contents; }
    .set-group-name { display: none; }
    .set-item { width: auto; }
    .set-page { padding: 10px; }
  }
</style>
