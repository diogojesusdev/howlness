import type { CostHint, CostInternals, CostReview, CostSummary, SessionCost } from '@howlness/protocol';
import { untrack } from 'svelte';
import { store } from '../store.svelte';
import { rangeText, spanOf, type Bars, type Period, type Preset } from './period';

/** What the cost views share: the period and the picked span stay while the user moves between them. */
export type CostTab = 'overview' | 'compare' | 'internals';

const MINUTE = 60_000;

class Costs {
  period = $state<Period>({ preset: 'month', back: 0, custom: null });
  /** The bars picked on the chart. */
  bars = $state<Bars | null>(null);
  /** Where Zoom in came from. */
  trail = $state<Array<{ period: Period; bars: Bars | null }>>([]);
  tab = $state<CostTab>('overview');
  /** Counts the reads that found something new, so an open view asks again after a turn. */
  revision = $state(0);
  #now = $state(Date.now());

  readonly span = $derived(spanOf(this.period, this.#now));

  /** "Now" moves on when a view opens or a turn ends, not while someone reads. */
  refresh(): void {
    if (Date.now() - this.#now > MINUTE) this.#now = Date.now();
    this.revision += 1;
  }

  #set(period: Period, bars: Bars | null = null): void {
    this.#now = Date.now();
    this.period = period;
    this.bars = bars;
  }

  preset(preset: Preset): void {
    this.trail = [];
    this.#set({ preset, back: 0, custom: null });
  }

  go(by: number): void {
    if (this.period.custom) return;
    this.#set({ ...this.period, back: Math.max(0, this.period.back + by) });
  }

  latest(): void {
    this.#set({ ...this.period, back: 0 });
  }

  dates(from: number, to: number): void {
    this.trail = [...this.trail, { period: this.period, bars: this.bars }];
    this.#set({ ...this.period, custom: [from, to] });
  }

  back(): void {
    const last = this.trail[this.trail.length - 1];
    if (!last) return;
    this.trail = this.trail.slice(0, -1);
    this.#set(last.period, last.bars);
  }

  /** From and to of what is shown: the picked bars, else the whole period. */
  range(summary: CostSummary | null): [number, number] {
    const first = this.bars && summary?.bars[this.bars[0]];
    const last = this.bars && summary?.bars[this.bars[1]];
    return first && last ? [first.from, last.to] : [this.span.from, this.span.to];
  }

  summary(workspace: string | null): Promise<CostSummary> {
    const { from, to, bucket } = this.span;
    const query = new URLSearchParams({ backend: store.backend, from: String(from), to: String(to), bucket, ...(workspace === null ? {} : { workspace }) });
    return store.api.get<CostSummary>(`/api/costs?${query}`);
  }

  internals(from: number, to: number): Promise<CostInternals> {
    return store.api.get<CostInternals>(`/api/costs/internals?${new URLSearchParams({ backend: store.backend, from: String(from), to: String(to) })}`);
  }

  session(id: string): Promise<SessionCost> {
    return store.api.get<SessionCost>(`/api/sessions/${id}/costs`);
  }

  async hint(id: string): Promise<CostHint | null> {
    return (await store.api.get<{ hint: CostHint | null }>(`/api/sessions/${id}/cost-hint`)).hint;
  }

  async dismissHint(id: string): Promise<void> {
    await store.api.del(`/api/sessions/${id}/cost-hint`);
  }

  /** Opens the app's Cost page on one of its tabs. */
  open(tab: CostTab = 'overview'): void {
    this.tab = tab;
    store.tab = 'cost';
  }

  /** A new session draft with the review prompt filled in; nothing runs until the user sends it. */
  review(level: CostReview['level'], scopeId: string | null, range: [number, number]): void {
    this.#draft(scopeId, { level, backend: store.backend, scopeId: level === 'workspace' ? scopeId : null, from: range[0], to: range[1] },
      reviewPrompt(level, rangeText(range[0], range[1])));
  }

  /** The same, to make howlness itself cheaper. */
  improve(range: [number, number]): void {
    this.#draft(store.activeScope?.id ?? null, { level: 'app', backend: store.backend, scopeId: null, from: range[0], to: range[1] },
      improvePrompt(rangeText(range[0], range[1])));
  }

  #draft(scopeId: string | null, review: CostReview, prompt: string): void {
    const target = scopeId ?? store.app?.scopes.find((scope) => scope.internal)?.id ?? null;
    store.tab = 'workspace';
    const open = (id: string) => {
      store.newSessionIn(id);
      store.draftCostReview = review;
      store.prefillComposer(null, prompt);
    };
    if (target) open(target);
    else void store.newTopLevelSession().then(() => {
      if (store.scopeId && store.draft) open(store.scopeId);
    });
  }
}

export const reviewPrompt = (level: CostReview['level'], when: string): string => `Review what ${level === 'workspace' ? 'this workspace' : 'I'} spent on the selected backend, ${when}. Use read_costs for the figures.

1. Show where the money went: by ${level === 'workspace' ? 'session' : 'workspace, session'}, kind of work, model and effort.
2. Look at the most expensive sessions and say what made them expensive.
3. Suggest what I could do differently, such as another model, lower effort, a smaller context limit, a new session or the Workspace Master.

Only suggest things I control. Say how sure you are, and what I would give up.`;

export const improvePrompt = (when: string): string => `Find ways to make howlness itself cheaper to run. Use read_costs for the figures of its internals, ${when}.

1. List what howlness adds to every session (instructions, tool definitions, background calls), with its size and cost.
2. Find what is large, repeated or rarely useful, and what grew recently.
3. Propose changes to howlness, each with the saving you expect and what could get worse.

Do not change any code yet.`;

export const costs = new Costs();

/** Reads something for a view: again whenever `key` changes, keeping the last answer on screen until the next one is there. */
export function reader<T>(key: () => string | null, read: () => Promise<T>) {
  let value = $state.raw<{ key: string; data: T } | null>(null);
  let error = $state<string | null>(null);
  let tries = $state(0);
  $effect(() => {
    const now = key();
    void tries;
    if (now === null) return;
    let live = true;
    untrack(read).then((data) => {
      if (!live) return;
      value = { key: now, data };
      error = null;
    }, (reason) => {
      if (live) error = reason instanceof Error ? reason.message : String(reason);
    });
    return () => { live = false; };
  });
  return {
    get value() { return value?.data ?? null; },
    /** The answer on screen is the one asked for now, not an older one. */
    get fresh() { return value !== null && value.key === key(); },
    get error() { return error; },
    retry() { tries += 1; },
  };
}
