import type { ChangeSummary, CheckoutResult } from '@howlness/protocol';

/**
 * The workspace top bar's OpenSpec change picker: the changes it lists (active and archived) and what picking one
 * does. Picking switches the OpenSpec view to the change, and for an active change whose branch differs from the
 * checkout's current branch it runs the same branch checkout the branch picker does; an archived change only
 * switches the view, and a branch that is already the current one does nothing more.
 */

/** The changes the picker lists, narrowed by the filter words (each must appear in the change's name or title). */
export function filterChanges(list: readonly ChangeSummary[], query = ''): ChangeSummary[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [...list];
  return list.filter((item) => {
    const haystack = `${item.name} ${item.title}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

/** Where a listed change stands, in the few words that fit at the end of its row: its label, with its task count while they are open. */
export function changeStateText(item: Pick<ChangeSummary, 'archived' | 'label' | 'tasks'>): string {
  if (item.archived) return 'archived';
  const open = !!item.tasks && item.tasks.total > 0 && item.tasks.done < item.tasks.total;
  return open ? `${item.label} ${item.tasks!.done}/${item.tasks!.total}` : item.label;
}

/** The change's title when it says more than its name does (an untitled proposal repeats the name). */
export function changeSubtitle(item: Pick<ChangeSummary, 'name' | 'title'>): string {
  const title = item.title.trim();
  return title.toLowerCase() === item.name.toLowerCase() ? '' : title;
}

/** What the picker talks to: the view's pick, the change's branch read and the checkout the branch picker runs. */
export interface ChangePickerApi {
  /** Switches the OpenSpec view to the change. */
  choose(scopeId: string, change: string): void;
  /** The change's branch (clarify.md's else `feat/<change>`) and the branch the store checkout is on now. */
  branchOf(scopeId: string, change: string): Promise<{ branch: string | null; current: string | null }>;
  /** Runs the branch checkout; a branch the checkout does not have starts the sort-it-out session like a refusal. */
  checkout(scopeId: string, branch: string): Promise<CheckoutResult>;
}

export type ChangePickOutcome =
  /** The view switched and nothing else was needed (an archived change, the one already picked, or its branch is current). */
  | { kind: 'picked' }
  /** The checkout moved to the change's branch. */
  | { kind: 'switched'; branch: string }
  /** Git refused (or the branch does not exist): a sort-it-out session was started for the user. */
  | { kind: 'refused'; branch: string; error: string; sessionId: string }
  /** Reading the branch or asking for the checkout failed before git could answer. */
  | { kind: 'failed'; error: string };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Picks `item` for `scopeId`: switches the view to it first (same frame), then, when it is not archived and its branch
 * differs from the checkout's current branch, attempts the checkout. An archived change never checks out a branch.
 */
export async function pickChange(
  scopeId: string,
  item: Pick<ChangeSummary, 'id' | 'archived'>,
  current: string | null,
  api: ChangePickerApi,
): Promise<ChangePickOutcome> {
  if (item.id === current) return { kind: 'picked' };
  api.choose(scopeId, item.id);
  if (item.archived) return { kind: 'picked' };
  try {
    const { branch, current: on } = await api.branchOf(scopeId, item.id);
    if (!branch || branch === on) return { kind: 'picked' };
    const result = await api.checkout(scopeId, branch);
    if (result.ok) return { kind: 'switched', branch: result.branch };
    return { kind: 'refused', branch, error: result.error, sessionId: result.session.id };
  } catch (error) {
    return { kind: 'failed', error: messageOf(error) };
  }
}
