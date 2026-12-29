import type { ChangeSummary, CheckoutResult } from '@howlness/protocol';

/**
 * Picking a branch in an OpenSpec folder (ADR-0080): the branch is the way to pick the active change, so what happens
 * after the pick decides what the views show.
 *  - the folder's own branch: nothing to check out; a change shown from another checkout gives way to it;
 *  - a branch a change's own checkout holds (ADR-0074): git refuses to check it out twice, and moving a session's files
 *    is not ours to do, so the pick shows that change and the folder stays where it is;
 *  - any other branch: the folder's checkout moves. Only when it did does the old change go; the views read the new
 *    branch's changes again before they draw anything, and a refusal leaves them as they were.
 */
export type BranchSelectOutcome = 'same' | 'pivoted' | 'switched' | 'refused' | 'failed';

export interface BranchSelectDeps {
  scopeId: string;
  /** The folder's own branch, null without git. */
  folderBranch: string | null;
  /** The open changes of the folder, with the ones in their own checkout. */
  changes: ChangeSummary[];
  checkout: (branch: string) => Promise<CheckoutResult>;
  choose: (change: string) => void;
  clear: () => void;
  setSwitching: (branch: string | null) => void;
  /** Reads the folder's changes again, fresh from the engine. */
  refresh: () => Promise<void>;
  toast: (kind: 'info' | 'error', text: string) => void;
  openSession: (id: string) => void;
}

/** The change whose own checkout is on `branch`, if any. */
export const changeHoldingBranch = (changes: ChangeSummary[], branch: string): ChangeSummary | null =>
  changes.find((change) => change.folder && change.branch === branch) ?? null;

export async function selectBranch(branch: string, deps: BranchSelectDeps): Promise<BranchSelectOutcome> {
  if (branch === deps.folderBranch) {
    deps.clear();
    return 'same';
  }
  const holder = changeHoldingBranch(deps.changes, branch);
  if (holder) {
    deps.choose(holder.id);
    return 'pivoted';
  }
  deps.setSwitching(branch);
  try {
    const result = await deps.checkout(branch);
    if (!result.ok) {
      deps.toast('error', `Could not switch to ${branch}: ${result.error.split('\n')[0]!.replace(/[:.]+$/, '')}. A session is working on it with you.`);
      deps.openSession(result.session.id);
      return 'refused';
    }
    deps.clear();
    await deps.refresh();
    deps.toast('info', `Switched to ${result.branch}.`);
    return 'switched';
  } catch (error) {
    deps.toast('error', error instanceof Error ? error.message : String(error));
    return 'failed';
  } finally {
    deps.setSwitching(null);
  }
}
