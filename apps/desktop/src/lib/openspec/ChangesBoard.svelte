<script lang="ts">
/**
 * The All changes tab of the side panel: every open change of an OpenSpec workspace in one list, grouped by who moves it
 * next (Needs you, Working, Ready for the next step, Waiting), each row with its title, its reason and the way to it. It
 * answers "what needs me, and what is next?" without opening one change after another; OpenSpec Overview stays the
 * place for everything about one change.
 *
 * Sessions come from the live list, so a question shows at once. What comes next is each change's own detail, read a few
 * at a time while the tab is on screen and again when that change moves. Opening the tab starts fresh; a live
 * refresh marks the rows that are still on screen as updating.
 */
import type { ChangeDetail, OpenSpecOverview, SessionSummary } from '@howlness/protocol';
import { untrack } from 'svelte';
import { store } from '../store.svelte';
import StateMark from '../components/StateMark.svelte';
import Spinner from '../components/Spinner.svelte';
import Button from '../ui/Button.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
import BoardStart from './BoardStart.svelte';
import { canStart, sharedCheckoutNote } from './boardStart';
import { boardGroups, boardRow, eachLimited, sessionLabel, type BoardRow } from './board';
import BoardStop from './BoardStop.svelte';
import BoardAnswer from './BoardAnswer.svelte';
import { canAnswerHere } from './boardAnswer';
import { fetchChange, fetchOverview, onOpenSpecChanged } from './openspec.svelte';
import BoardTell from './BoardTell.svelte';
import { progressView } from './progress.svelte';
import { newChange } from './newChange.svelte';

let { scopeId, visible, onShowChange }: {
  scopeId: string;
  visible: boolean;
  /** A row was picked: the panel shows that change in OpenSpec Overview. */
  onShowChange: () => void;
} = $props();

/** Changes read at once: each read may spawn git in every code repo. */
const READS = 3;

let overview = $state<OpenSpecOverview | null>(null);
let error = $state<string | null>(null);
let details = $state<Record<string, ChangeDetail | string>>({});
let updating = $state(false);
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const fresh = { fresh: true };

$effect(() => {
  const id = scopeId;
  overview = null;
  details = {};
  error = null;
  updating = false;
  if (!visible) return;
  let live = true;
  let revision = 0;
  let pending = false;
  const load = async (only: string | null) => {
    const request = ++revision;
    const current = () => live && request === revision;
    // An event arriving during a read can supersede other unfinished changes as well as its own.
    if (pending) only = null;
    pending = true;
    if (progressView.switching[id]) {
      overview = null;
      details = {};
    }
    updating = overview !== null;
    error = null;
    try {
      const next = await fetchOverview(id, fresh);
      if (!current()) return;
      const active = new Set(next.changes.map((change) => change.id));
      details = Object.fromEntries(Object.entries(details).filter(([change]) => active.has(change)));
      overview = next;
      const changes = [...active].filter((change) => !only || change === only || !details[change] || typeof details[change] === 'string');
      await eachLimited(changes, READS, async (change) => {
        if (!current()) return;
        try {
          const detail = await fetchChange(id, change, fresh);
          if (current()) details[change] = detail;
        } catch (cause) {
          if (current()) details[change] = errorText(cause);
        }
      });
    } catch (cause) {
      if (!current()) return;
      overview = null;
      details = {};
      error = errorText(cause);
    } finally {
      if (current()) {
        pending = false;
        updating = false;
      }
    }
  };
  untrack(() => void load(null));
  const stop = onOpenSpecChanged(id, (change) => void load(change), 400);
  return () => { live = false; stop(); };
});

const sessionsByChange = $derived.by(() => {
  const out = new Map<string, SessionSummary[]>();
  for (const session of store.sessionIndex.all) {
    if (session.scopeId !== scopeId) continue;
    const change = store.sessionIndex.change(session);
    if (change) out.set(change, [...(out.get(change) ?? []), session]);
  }
  return out;
});
const rows = $derived((progressView.switching[scopeId] ? [] : overview?.changes ?? []).map((change) => {
  const fact = details[change.id];
  return boardRow(change, typeof fact === 'string' ? null : fact ?? null, sessionsByChange.get(change.name) ?? [], typeof fact === 'string' ? fact : undefined);
}));
const groups = $derived(boardGroups(rows));
const shown = $derived(progressView.current?.scopeId === scopeId ? progressView.current.change.id : null);

/** The ready changes ticked to start together, by id. A row that stops being ready leaves the tick behind. */
let ticked = $state<Record<string, boolean>>({});
const tickedRows = $derived(rows.filter((row) => ticked[row.id] && canStart(row)));
/** Why a row's last start did not happen, said in the row until it is tried again. */
let refused = $state<Record<string, string | null>>({});
const startResult = (reasons: Record<string, string | null>) => { refused = { ...refused, ...reasons }; };
const tickAll = () => { ticked = Object.fromEntries(rows.filter(canStart).map((row) => [row.id, true])); };

/** Whether the name adds something to the title: an untitled proposal repeats it. */
const named = (row: BoardRow): boolean => row.title.trim().toLowerCase() !== row.name.toLowerCase();

function showChange(row: BoardRow): void {
  progressView.choose(scopeId, row.id);
  onShowChange();
}

/** The session whose question is open in the list; one at a time, so the list stays a list. */
let answering = $state<string | null>(null);

const markOf = (row: BoardRow): string => (row.group === 'needs' ? (row.tone === 'error' ? 'failed' : 'needs') : row.group === 'working' ? 'running' : '');
</script>

<div class="cb">
  {#if error && !overview}
    <div class="os-banner err" role="alert">{error}</div>
  {:else if !overview || progressView.switching[scopeId]}
    <Loading what="the changes" />
  {:else if updating}
    <span class="cb-updating" role="status">Updating…</span>
  {:else if rows.length === 0}
    <EmptyState line>
      {overview.branch ? `No open change on ${overview.branch}.` : 'No open change yet.'}
      {#snippet action()}<Button size="sm" icon="plus" quiet onclick={() => newChange.open(scopeId)}>New change…</Button>{/snippet}
    </EmptyState>
  {/if}

  {#if rows.length}<BoardTell {scopeId} {rows} {shown} />{/if}

  {#each groups as group (group.id)}
    <section class="cb-group" aria-label={group.title}>
      <header class="cb-head">
        <h3 class="cb-group-title" class:needs={group.id === 'needs'}>{group.title}</h3>
        <span class="cb-count">{group.rows.length}</span>
        {#if group.id === 'ready'}
          <BoardStart {scopeId} rows={tickedRows} bulk onClear={(keep) => (ticked = Object.fromEntries(keep.map((id) => [id, true])))} onAll={group.rows.length > 1 ? tickAll : undefined} onResult={startResult} />
        {/if}
        <!-- At the end of this line: what can be done to the whole group at once. -->
        {#if group.id === 'working' && group.rows.length > 1}<BoardStop rows={group.rows} bulk />{/if}
      </header>
      <ul class="cb-list">
        {#each group.rows as row (row.id)}
          <li class="cb-row" class:on={row.id === shown}>
            <span class="cb-lead">
              {#if group.id === 'reading'}<Spinner size={10} />{:else if canStart(row)}
                <input type="checkbox" aria-label={`Tick ${row.name} to start it with others`} data-tip="Tick changes to start them together" checked={!!ticked[row.id]} onchange={(event) => (ticked[row.id] = event.currentTarget.checked)} />
              {:else}<StateMark state={markOf(row)} seed={row.session?.id} approval={!!row.session?.awaitsApproval} />{/if}
            </span>
            <button type="button" class="cb-main" data-tip={`${row.title}\n${row.line}\n\nShow ${row.name} in OpenSpec Overview`} onclick={() => showChange(row)}>
              <span class="cb-title">{row.title}</span>
              <span class="cb-line">{#if named(row) || row.tasks}<span class="cb-name">{[named(row) ? row.name : '', row.tasks].filter(Boolean).join(' ')}</span>{/if} <span class={`cb-why ${row.tone}`}>{row.line}</span></span>
            </button>
            {#if refused[row.id] && canStart(row)}<p class="cb-refused" role="alert">Could not start: {refused[row.id]}</p>{/if}
            <span class="cb-acts">
              <BoardStart {scopeId} rows={[row]} onResult={startResult} />
              <!-- What moves the change comes first, Open last. -->
              {#if group.id === 'working'}<BoardStop rows={[row]} />{/if}
              {#if row.session}
                {@const session = row.session}
                {#if canAnswerHere(row, store.sessionId)}
                  <Button size="sm" quiet pressed={answering === session.id} aria-expanded={answering === session.id} title={`Answer ${row.name} here`} onclick={() => (answering = answering === session.id ? null : session.id)}>{session.awaitsApproval ? 'Review' : 'Answer'}</Button>
                {/if}
                <Button size="sm" quiet title={`Open the ${sessionLabel(session)} session of ${row.name}`} onclick={() => void store.openSession(scopeId, session.id)}>Open</Button>
              {/if}
            </span>
            {#if row.session && answering === row.session.id && canAnswerHere(row, store.sessionId)}
              {#key answering}<BoardAnswer {scopeId} session={row.session} onDone={() => (answering = null)} />{/key}
            {/if}
          </li>
        {/each}
      </ul>
      {#if group.id === 'ready' && sharedCheckoutNote(tickedRows)}<p class="cb-note" role="note">{sharedCheckoutNote(tickedRows)}</p>{/if}
    </section>
  {/each}
</div>

<style>
  .cb { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; padding: 6px 10px 12px; font-size: var(--type-control); }
  .cb-updating { font-size: var(--type-hint); color: var(--muted); }
  .cb-group { display: grid; gap: 2px; min-width: 0; }
  .cb-head { display: flex; align-items: center; gap: 6px; min-width: 0; min-height: var(--ctl-sm); }
  .cb-group-title { margin: 0; font-size: var(--type-hint); font-weight: 600; color: var(--muted); }
  .cb-group-title.needs { color: var(--warn); }
  .cb-count { font-size: var(--type-hint); color: var(--faint); }
  .cb-list { list-style: none; display: grid; margin: 0; padding: 0; min-width: 0; }
  .cb-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0 6px; min-width: 0; padding-right: 2px; }
  .cb-row:hover { background: color-mix(in srgb, var(--text-bright) 4%, transparent); }
  .cb-row.on { background: var(--surface-selected); }
  .cb-note { margin: 2px 0 0; font-size: var(--type-hint); line-height: 1.4; color: var(--warn); }
  /* On its own line under the row, whatever comes after it in the markup. */
  .cb-refused { order: 1; flex: 1 0 100%; margin: 0 0 5px; padding-left: 22px; font-size: var(--type-hint); line-height: 1.4; color: var(--error); overflow-wrap: anywhere; }
  .cb-lead input { width: 13px; height: 13px; margin: 0; accent-color: var(--primary); cursor: pointer; }
  .cb-lead { flex: none; display: grid; place-items: center; width: 16px; }
  /* Two lines on purpose: the title is what tells changes apart, and the reason is why the row is in its group. */
  .cb-main { flex: 1; min-width: 0; display: grid; gap: 1px; padding: 5px 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .cb-main:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
  .cb-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; color: var(--text); }
  .cb-line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--type-hint); color: var(--muted); }
  .cb-name { font-family: var(--mono); color: var(--faint); margin-right: 4px; }
  .cb-why.needs { color: var(--warn); }
  .cb-why.error { color: var(--error); }
  .cb-why.running { color: var(--running); }
  .cb-acts { flex: none; display: flex; align-items: center; gap: 2px; }
</style>
