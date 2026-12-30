<script lang="ts">
/** Ctrl P: one box that opens any session, workspace, view or setting, and starts the common actions. */
import { onMount, tick } from 'svelte';
import type { SessionSummary } from '@howlness/protocol';
import Dialog from '../ui/Dialog.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import SearchField from '../ui/SearchField.svelte';
import Icon from './Icon.svelte';
import StateMark from './StateMark.svelte';
import { newChange } from '../openspec/newChange.svelte';
import { fmtTime } from '../format';
import { goalMark, searchPalette, trackerSearchWords, type GoalMark, type PaletteItem } from '../palette';
import { awaitsApproval, stateMark, type SessionMark } from '../orchestration';
import { isHookSession } from '../railSessions';
import { APP_SETTINGS, workspaceSettings } from '../settingsNav';
import { overlays } from '../overlays.svelte';
import { store } from '../store.svelte';
import { costs } from '../costs/costs.svelte';
import { scopeViewAllowed } from '../noWorkspace';

interface GoalView {
  id: string;
  label: string;
  count: number;
  mark: SessionMark;
  approval: boolean;
  subgroups: Array<{ label: string; sessions: SessionSummary[] }>;
  loose: SessionSummary[];
}

interface BaseRow {
  key: string;
  /** Its place among the selectable rows (keyboard and click target), when it is selectable. */
  option?: number;
}

type Row = BaseRow & (
  | { kind: 'heading'; label: string }
  | { kind: 'subgroup'; label: string }
  | { kind: 'goal'; goal: GoalView }
  | { kind: 'session'; session: SessionSummary }
  | { kind: 'item'; item: PaletteItem }
);

let query = $state('');
let active = $state(0);
let field = $state<HTMLInputElement | null>(null);
let list = $state<HTMLElement | null>(null);
/** Goals start expanded (design T15); folding one lasts while the palette is open. */
let folded = $state<Record<string, boolean>>({});

const scope = $derived(store.scopeId ? store.scope(store.scopeId) : null);
const tracker = $derived(store.app?.sessionTracker ?? null);
const trackerWords = $derived(tracker?.enabled ? trackerSearchWords(tracker.goals) : new Map<string, string>());
const items = $derived.by((): PaletteItem[] => {
  const out: PaletteItem[] = [];
  const here = scope;
  if (here && !here.internal) out.push({ id: 'do:new', group: 'Do', label: 'New session', detail: here.label, icon: 'message-square-plus', words: 'start chat', run: () => { store.tab = 'workspace'; store.newSessionIn(here.id); } });
  if (here?.openspec) out.push({ id: 'do:change', group: 'Do', label: 'New change', detail: here.label, icon: 'plus', words: 'openspec start', run: () => { store.tab = 'workspace'; newChange.open(here.id); } });
  out.push({ id: 'do:keys', group: 'Do', label: 'Keyboard shortcuts', detail: '?', icon: 'circle-help', words: 'help keys', run: () => { overlays.shortcuts = true; } });
  const sessions = (store.app?.sessions ?? []).filter((session) => !session.archivedAt && !isHookSession(session))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  for (const session of sessions) {
    // The tracker's goal and subgroup labels are extra search words for the sessions they describe (design T10).
    const goalWords = trackerWords.get(session.id);
    out.push({
      id: `s:${session.id}`, group: 'Sessions', label: session.title, icon: 'messages',
      detail: sessionDetail(session),
      ...(goalWords ? { words: goalWords } : {}),
      run: () => { store.tab = 'workspace'; void store.openSession(session.scopeId, session.id); },
    });
  }
  for (const entry of store.app?.scopes ?? []) {
    if (!entry.internal) out.push({ id: `w:${entry.id}`, group: 'Workspaces', label: entry.label, detail: entry.path?.split(/[\\/]/).slice(-3, -1).join('/') || undefined, words: entry.path ?? undefined, icon: entry.kind === 'repo' ? 'worktree' : 'folder', run: () => { store.tab = 'workspace'; void store.selectScope(entry.id); } });
  }
  out.push({ id: 'g:reviews', group: 'Go to', label: 'PR reviews', icon: 'git-pull-request', words: 'pull requests', run: () => { store.tab = 'reviews'; } });
  out.push({ id: 'g:cost', group: 'Go to', label: 'Cost', detail: 'Every workspace', icon: 'coins', words: 'spend usage money credits compare', run: () => costs.open() });
  out.push({ id: 'g:internals', group: 'Go to', label: 'howlness internals', detail: 'Cost', icon: 'coins', words: 'prompt size tokens tool definitions', run: () => costs.open('internals') });
  if (here) {
    const views: Array<[Parameters<typeof store.pickScopeView>[0], string, PaletteItem['icon']]> = [
      ['sessions', 'Sessions', 'messages'], ['source', 'Source control', 'git-branch'], ['artifacts', here.openspec ? 'OpenSpec artifacts' : 'Files', 'files'],
      ['repoArtifacts', 'Workspace artifacts', 'artifact'], ...(store.terminalAvailable ? [['terminal', 'Terminal', 'terminal'] as const] : []) as never[],
      ...(here.openspec ? [['validate', 'OpenSpec validate', 'list-checks'] as const] : []) as never[],
      ['cost', 'Cost: this workspace', 'coins'], ['notes', 'My notes', 'square-pen'], ['memory', 'Memory: this workspace', 'memory'],
    ];
    for (const [id, label, icon] of views) {
      if (!scopeViewAllowed(id, !!here.internal)) continue;
      out.push({ id: `v:${id}`, group: 'Go to', label, detail: here.label, icon, run: () => { store.tab = 'workspace'; store.pickScopeView(id); } });
    }
  }
  for (const group of APP_SETTINGS) for (const item of group.items) {
    out.push({ id: `a:${item.id}`, group: 'Settings', label: item.label, detail: 'Every workspace', icon: item.icon, words: `settings ${item.hint}`, run: () => store.openSettingsTab(item.id) });
  }
  if (here && !here.internal) for (const group of workspaceSettings(!!here.openspec)) for (const item of group.items) {
    out.push({ id: `ws:${item.id}`, group: 'Settings', label: item.label, detail: here.label, icon: item.icon, words: `workspace settings ${item.hint}`, run: () => store.openWorkspaceSettings(item.id) });
  }
  return out;
});

/** The tracker's goals, fitted to the sessions this UI knows about (a session deleted or archived meanwhile drops out). */
const goals = $derived.by((): GoalView[] => {
  if (!tracker?.enabled) return [];
  const byId = new Map((store.app?.sessions ?? []).filter((session) => !session.archivedAt && !isHookSession(session)).map((session) => [session.id, session]));
  const out: GoalView[] = [];
  for (const goal of tracker.goals) {
    const members = goal.sessionIds.map((id) => byId.get(id)).filter((session): session is SessionSummary => !!session);
    if (!members.length) continue;
    const inGoal = new Map(members.map((session) => [session.id, session]));
    const used = new Set<string>();
    const subgroups = (goal.subgroups ?? []).map((subgroup) => {
      const sessions = subgroup.sessionIds.map((id) => inGoal.get(id)).filter((session): session is SessionSummary => !!session);
      for (const session of sessions) used.add(session.id);
      return { label: subgroup.label, sessions };
    }).filter((subgroup) => subgroup.sessions.length > 0);
    const loose = members.filter((session) => !used.has(session.id));
    const marks = members.map((session): GoalMark => stateMark(session));
    const waiting = members.filter((session) => stateMark(session) === 'needs');
    out.push({
      id: goal.id, label: goal.label, count: members.length, mark: goalMark(marks),
      approval: waiting.length > 0 && waiting.every((session) => awaitsApproval(session)),
      subgroups, loose,
    });
  }
  return out;
});
/** With an empty box the goals block replaces the normal Sessions group, and only while the tracker has something to show. */
const showGoals = $derived(!query.trim() && !!tracker?.enabled && goals.length > 0);

const pool = $derived.by(() => showGoals ? items.filter((item) => item.group !== 'Sessions') : items);
const hits = $derived(searchPalette(pool, query, query.trim() ? 8 : 5));
const view = $derived.by((): { rows: Row[]; count: number } => {
  const out: Row[] = [];
  let count = 0;
  if (!showGoals) {
    for (const item of hits) out.push({ kind: 'item', key: `item:${item.id}`, item, option: count++ });
    return { rows: out, count };
  }
  out.push({ kind: 'heading', key: 'heading:tracker', label: 'Sessions Tracker' });
  for (const goal of goals) {
    const isFolded = folded[goal.id] === true;
    out.push({ kind: 'goal', key: `goal:${goal.id}`, goal, option: count++ });
    if (isFolded) continue;
    for (const [index, subgroup] of goal.subgroups.entries()) {
      out.push({ kind: 'subgroup', key: `sub:${goal.id}:${index}`, label: subgroup.label });
      for (const session of subgroup.sessions) out.push({ kind: 'session', key: `gs:${goal.id}:${session.id}`, session, option: count++ });
    }
    for (const session of goal.loose) out.push({ kind: 'session', key: `gs:${goal.id}:${session.id}`, session, option: count++ });
  }
  let group: string | null = null;
  for (const item of hits) {
    if (item.group === 'Sessions') continue;
    if (item.group !== group) {
      group = item.group;
      out.push({ kind: 'heading', key: `heading:${item.group}`, label: item.group });
    }
    out.push({ kind: 'item', key: `item:${item.id}`, item, option: count++ });
  }
  return { rows: out, count };
});
const rows = $derived(view.rows);
const activeClamped = $derived(Math.min(active, Math.max(0, view.count - 1)));
const activeRow = $derived(rows.find((row) => row.option === activeClamped) ?? null);
$effect(() => { void query; active = 0; });
$effect(() => { void tick().then(() => field?.focus()); });
onMount(() => { void store.refreshTracker(); });

function sessionDetail(session: SessionSummary): string {
  return `${store.scope(session.scopeId)?.label ?? 'No workspace'} · ${fmtTime(session.updatedAt)}`;
}
function close(): void { overlays.search = false; }
function run(item: PaletteItem): void {
  close();
  item.run();
}
function toggle(goal: GoalView): void {
  folded = { ...folded, [goal.id]: folded[goal.id] !== true };
}
function runRow(row: Row): void {
  if (row.option === undefined) return;
  if (row.kind === 'goal') toggle(row.goal);
  else if (row.kind === 'session') {
    close();
    store.tab = 'workspace';
    void store.openSession(row.session.scopeId, row.session.id);
  } else if (row.kind === 'item') run(row.item);
}
function key(event: KeyboardEvent): void {
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
  if (step && view.count) {
    event.preventDefault();
    active = (activeClamped + step + view.count) % view.count;
    void tick().then(() => list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }));
  } else if (event.key === 'Enter' && activeRow) {
    event.preventDefault();
    runRow(activeRow);
  }
}
</script>

<Dialog title="Search howlness" icon="search" width={620} class="pal" onclose={close}>
  {#snippet bar()}
    <SearchField bind:value={query} bind:el={field} noun="sessions, workspaces, settings and actions" label="Search howlness" onkeydown={key}
      role="combobox" aria-expanded="true" aria-controls="pal-list" aria-activedescendant={activeRow?.option !== undefined ? `pal-${activeRow.option}` : undefined} />
  {/snippet}
  <div class="pal-list" id="pal-list" role="listbox" aria-label="Results" bind:this={list}>
    {#each rows as row (row.key)}
      {#if row.kind === 'heading'}
        <div class="pal-group" role="presentation">{row.label}</div>
      {:else if row.kind === 'subgroup'}
        <div class="pal-group pal-subgroup" role="presentation">{row.label}</div>
      {:else if row.kind === 'goal'}
        <button type="button" class="pal-item pal-goal" id={`pal-${row.option}`} role="option" tabindex="-1" aria-selected={row.option === activeClamped}
          class:on={row.option === activeClamped}
          onmousemove={() => (active = row.option ?? 0)} onclick={() => runRow(row)}>
          <Icon name={folded[row.goal.id] === true ? 'chevron-right' : 'chevron-down'} size={14} />
          <span class="pal-label">{row.goal.label}</span>
          <span class="pal-detail">{row.goal.count} {row.goal.count === 1 ? 'session' : 'sessions'}</span>
          {#if row.goal.mark}<span class="pal-mark"><StateMark state={row.goal.mark} approval={row.goal.approval} seed={row.goal.id} /></span>{/if}
        </button>
      {:else if row.kind === 'session'}
        <button type="button" class="pal-item pal-nested" id={`pal-${row.option}`} role="option" tabindex="-1" aria-selected={row.option === activeClamped}
          class:on={row.option === activeClamped}
          onmousemove={() => (active = row.option ?? 0)} onclick={() => runRow(row)}>
          <Icon name="messages" size={14} /><span class="pal-label">{row.session.title}</span><span class="pal-detail">{sessionDetail(row.session)}</span>
        </button>
      {:else}
        <button type="button" class="pal-item" id={`pal-${row.option}`} role="option" tabindex="-1" aria-selected={row.option === activeClamped}
          class:on={row.option === activeClamped}
          onmousemove={() => (active = row.option ?? 0)} onclick={() => runRow(row)}>
          <Icon name={row.item.icon} size={14} /><span class="pal-label">{row.item.label}</span>{#if row.item.detail}<span class="pal-detail">{row.item.detail}</span>{/if}
        </button>
      {/if}
    {:else}
      {#if !showGoals}<EmptyState line>Nothing matches “{query.trim()}”.</EmptyState>{/if}
    {/each}
  </div>
</Dialog>

<style>
  .pal-list { display: grid; grid-template-columns: minmax(0, 1fr); grid-auto-rows: max-content; align-content: start; height: min(52vh, 460px); overflow-y: auto; }
  .pal-group { padding: 8px 8px 3px; color: var(--faint); font-size: var(--type-hint); }
  .pal-subgroup { padding: 5px 8px 2px 31px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pal-item { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 30px; padding: 3px 8px; border: 0; background: transparent; color: var(--text); font: inherit; font-size: var(--type-control); text-align: left; cursor: pointer; }
  .pal-item > :global(.hl-ico) { flex: none; color: var(--muted); }
  .pal-item.on { background: color-mix(in srgb, var(--primary) 16%, transparent); color: var(--text-bright); }
  .pal-goal .pal-label { font-weight: 500; }
  .pal-nested { padding-left: 22px; }
  .pal-mark { flex: none; display: inline-flex; align-items: center; }
  .pal-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pal-detail { margin-left: auto; flex: 0 1 auto; max-width: 45%; overflow: hidden; color: var(--faint); font-size: var(--type-hint); text-overflow: ellipsis; white-space: nowrap; }
</style>
