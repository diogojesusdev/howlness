import type { ReviewCost, SessionSummary } from '@howlness/protocol';
import { paths } from './paths.js';
import { readJson, writeJson } from './store.js';

/** What a session needs to be costed: its own totals and where it hangs from. */
export type CostSession = Pick<SessionSummary, 'id' | 'costUsd' | 'credits' | 'parentId' | 'sideOf' | 'reviewId' | 'groupId'>;

/** The review or the group a session's cost counts for. */
export interface CostTag {
  reviewId?: string;
  groupId?: string;
}

const MAX_DEPTH = 10;
const roundUsd = (value: number) => Math.round(value * 10_000) / 10_000;
const roundCredits = (value: number) => Math.round(value * 100) / 100;

/**
 * The review or group a session belongs to: its own tag, else the tag of the session it was started from. A review's
 * sub-agents (`parentId`) and the side chat asked beside one of its sessions (`sideOf`) carry no tag of their own, but
 * what they cost is the review's.
 */
export function costTagOf(session: CostSession, byId: Map<string, CostSession>): CostTag | null {
  let current: CostSession | undefined = session;
  for (let depth = 0; current && depth < MAX_DEPTH; depth += 1) {
    if (current.reviewId) return { reviewId: current.reviewId };
    if (current.groupId) return { groupId: current.groupId };
    const next: string | null | undefined = current.parentId ?? current.sideOf;
    current = next ? byId.get(next) : undefined;
  }
  return null;
}

type Pair = [number, number];

interface Totals {
  reviews: Map<string, Pair>;
  groups: Map<string, Pair>;
}

function add(map: Map<string, Pair>, id: string, usd: number, credits: number): void {
  const old = map.get(id) ?? [0, 0];
  map.set(id, [old[0] + usd, old[1] + credits]);
}

const toCost = ([usd, credits]: Pair): ReviewCost | null => (usd > 0 || credits > 0
  ? { usd: roundUsd(usd), ...(credits > 0 ? { credits: roundCredits(credits) } : {}) }
  : null);

interface BankFile {
  reviews: Record<string, Pair>;
  groups: Record<string, Pair>;
}

/**
 * What every review and group cost (ADR-0065): the sum of its sessions, their sub-agents and the side chats asked beside
 * them, plus what deleted or cleared sessions cost (kept apart, like OpenSpec's removed cost, so a total never drops
 * when a session goes). Each session counts once, for one review or group; a pull request listed under two Jira
 * items is still one review, so a total over several reviews adds each review id once.
 */
export class ReviewCosts {
  #sessions: () => CostSession[];
  #file: () => string;
  #bank: BankFile | null = null;

  constructor(options: { sessions: () => CostSession[]; file?: () => string }) {
    this.#sessions = options.sessions;
    this.#file = options.file ?? (() => paths.reviewCostBank());
  }

  /** Keeps a session's own cost, before it is deleted or its totals are reset, when it counts for a review or group. */
  keep(removed: CostSession, all: CostSession[]): void {
    const usd = Number(removed.costUsd) || 0;
    const credits = Number(removed.credits) || 0;
    if (!(usd > 0) && !(credits > 0)) return;
    const byId = new Map([...all, removed].map((session) => [session.id, session]));
    const tag = costTagOf(removed, byId);
    if (!tag) return;
    const bank = this.#read();
    const table = tag.reviewId ? bank.reviews : bank.groups;
    const id = (tag.reviewId ?? tag.groupId)!;
    const old = table[id] ?? [0, 0];
    table[id] = [old[0] + usd, old[1] + credits];
    writeJson(this.#file(), bank);
  }

  /** Drops what was kept for a review or group that is gone. */
  forget(id: string): void {
    const bank = this.#read();
    if (!(id in bank.reviews) && !(id in bank.groups)) return;
    delete bank.reviews[id];
    delete bank.groups[id];
    writeJson(this.#file(), bank);
  }

  #read(): BankFile {
    if (this.#bank) return this.#bank;
    const raw = readJson<Partial<BankFile>>(this.#file(), {});
    this.#bank = { reviews: { ...(raw.reviews ?? {}) }, groups: { ...(raw.groups ?? {}) } };
    return this.#bank;
  }

  #totals(): Totals {
    const sessions = this.#sessions();
    const byId = new Map(sessions.map((session) => [session.id, session]));
    const totals: Totals = { reviews: new Map(), groups: new Map() };
    for (const session of sessions) {
      const usd = Number(session.costUsd) || 0;
      const credits = Number(session.credits) || 0;
      if (!(usd > 0) && !(credits > 0)) continue;
      const tag = costTagOf(session, byId);
      if (tag?.reviewId) add(totals.reviews, tag.reviewId, usd, credits);
      else if (tag?.groupId) add(totals.groups, tag.groupId, usd, credits);
    }
    const bank = this.#read();
    for (const [id, [usd, credits]] of Object.entries(bank.reviews)) add(totals.reviews, id, usd, credits);
    for (const [id, [usd, credits]] of Object.entries(bank.groups)) add(totals.groups, id, usd, credits);
    return totals;
  }

  /** The cost of every review and group that has any, from one pass over the sessions. */
  all(): { reviews: Map<string, ReviewCost>; groups: Map<string, ReviewCost> } {
    const totals = this.#totals();
    const out = { reviews: new Map<string, ReviewCost>(), groups: new Map<string, ReviewCost>() };
    for (const [id, pair] of totals.reviews) {
      const cost = toCost(pair);
      if (cost) out.reviews.set(id, cost);
    }
    for (const [id, pair] of totals.groups) {
      const cost = toCost(pair);
      if (cost) out.groups.set(id, cost);
    }
    return out;
  }
}

/** The total of several costs, or null when none of them has any. Give each review id once: a total over a PBI never counts one twice. */
export function sumCosts(costs: Array<ReviewCost | null | undefined>): ReviewCost | null {
  let usd = 0;
  let credits = 0;
  for (const cost of costs) {
    if (!cost) continue;
    usd += cost.usd;
    credits += cost.credits ?? 0;
  }
  return toCost([usd, credits]);
}
