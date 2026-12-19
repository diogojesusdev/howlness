import type { ChangeDetail, ChangeRepos, ChangeSummary, ChecksReport, SessionSummary } from '@howlness/protocol';
import type { IconName } from '../icons';
import { launchedState, leadRole } from '../orchestration';

export const MAX_SUGGESTIONS = 5;

export interface SuggestedPrompt {
  /** Short scannable button label. */
  label: string;
  /** Exact prompt sent to the session when clicked. */
  prompt: string;
  /** Semantic icon from `lib/icons.ts`. */
  icon: IconName;
}

/** One clickable row of the empty Change Master card's "Things you can ask it" list. */
export interface AskItem {
  label: string;
  prompt: string;
  icon?: IconName;
  /** An example ask, shown in quotes rather than as a short action label. */
  quote?: boolean;
}

/** The state-driven suggestions first, then the role's example asks, every one a prompt to send on click. */
export function changeMasterAskList(items: SuggestedPrompt[], examples: string[]): AskItem[] {
  const asks: AskItem[] = [...items];
  const seen = new Set(asks.map((item) => item.prompt));
  for (const example of examples) {
    const prompt = example.trim();
    if (!prompt || seen.has(prompt)) continue;
    seen.add(prompt);
    asks.push({ label: prompt, prompt, quote: true });
  }
  return asks;
}

const isLiveSession = (session: SessionSummary, selfId?: string) =>
  session.id !== selfId && !session.archivedAt && !session.parentId && session.kind !== 'temporary';

const waitsForUser = (session: SessionSummary) =>
  launchedState(session) === 'needs' && !session.questionFor;

const sessionName = (session: SessionSummary) =>
  session.openspec?.stage || session.title;

const findAction = (detail: ChangeDetail, name: string) =>
  detail.actions.find((action) => action.name === name) ?? null;

function collect(candidates: Array<SuggestedPrompt | null | false | undefined>): SuggestedPrompt[] {
  const out: SuggestedPrompt[] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    if (!item || seen.has(item.label)) continue;
    seen.add(item.label);
    out.push(item);
    if (out.length === MAX_SUGGESTIONS) break;
  }
  return out;
}

const STATUS_UPDATE: SuggestedPrompt = {
  label: 'Status update',
  prompt: 'Status update',
  icon: 'activity',
};

const START_NEW_CHANGE: SuggestedPrompt = {
  label: 'Start a new change',
  prompt: 'Help me create a new OpenSpec change — ask me for the goal and Jira key (if any).',
  icon: 'plus',
};

/**
 * Deterministic suggested prompts (up to 5) for a change's Change Master,
 * driven by the change's current OpenSpec state, checks, and live sessions.
 */
export function changeMasterSuggestions(input: {
  detail: ChangeDetail | null;
  checks?: ChecksReport | null;
  /** The change's code repos and their pull requests; null while unknown. */
  repos?: ChangeRepos | null;
  sessions: SessionSummary[];
  selfId?: string;
}): SuggestedPrompt[] {
  const { detail, checks = null, repos = null, selfId } = input;
  const peers = input.sessions.filter((session) => isLiveSession(session, selfId));
  const failed = peers.filter((session) => launchedState(session) === 'error');
  const waiting = peers.filter(waitsForUser);
  const finished = peers.filter((session) => !leadRole(session) && launchedState(session) === 'idle' && !!session.lastTurnEndedAt);

  const urgent: Array<SuggestedPrompt | null> = [
    failed.length === 1
      ? {
          label: `Check failed ${sessionName(failed[0]!)}`,
          prompt: `The ${sessionName(failed[0]!)} session failed or stopped. Check what happened and retry it if appropriate.`,
          icon: 'rotate-cw',
        }
      : failed.length > 1
        ? {
            label: 'Check failed sessions',
            prompt: 'Some sessions for this change failed or stopped. Check what happened and tell me which ones to retry.',
            icon: 'rotate-cw',
          }
        : null,
    waiting.length > 0
      ? {
          label: 'What needs my input?',
          prompt: 'Which sessions for this change are waiting for my input, and what decisions do they need?',
          icon: 'message-circle-question',
        }
      : null,
  ];

  if (!detail) {
    return collect([
      ...urgent,
      STATUS_UPDATE,
      { label: "What's the next step?", prompt: 'What should we do next on this change?', icon: 'arrow-right' },
      { label: 'Review open sessions', prompt: 'Summarize the current sessions for this change and whether anything needs attention.', icon: 'messages' },
    ]);
  }

  if (detail.archived) {
    return collect([
      ...urgent,
      { label: 'Summarize this change', prompt: 'Summarize what this archived change delivered and any follow-ups left open.', icon: 'file-text' },
      { label: 'Check main specs', prompt: 'Confirm that the delta specs from this change were synced into openspec/specs/.', icon: 'shield-check' },
      finished.length > 0
        ? { label: 'Archive finished sessions', prompt: 'Archive the finished stage sessions for this change.', icon: 'archive' }
        : { label: 'Any follow-up work?', prompt: 'Are there any open questions, TODOs, or follow-up items left from this change?', icon: 'list-checks' },
    ]);
  }

  const openPr = findAction(detail, 'Open PR');
  const openPrReady = !!openPr?.enabled && !openPr.running;
  const localEnv = findAction(detail, 'Local env');
  const localEnvReady = !!localEnv?.enabled && !localEnv.running;
  const reviewAction = findAction(detail, 'Review');
  const proposeAction = findAction(detail, 'Propose');
  const applyAction = findAction(detail, 'Apply');
  const archiveAction = findAction(detail, 'Archive');
  const syncAction = findAction(detail, 'Sync');
  const hasProposal = detail.artifacts.some((artifact) => artifact.id === 'proposal' && artifact.present);
  const dueChecks = (checks?.checks ?? []).filter((check) => check.enabled && !check.running && (check.run.kind === 'never' || check.run.kind === 'stale'));

  const checksPrompt = (): SuggestedPrompt | null => {
    if (dueChecks.length === 0) return null;
    if (dueChecks.length === 1) {
      const name = dueChecks[0]!.name;
      return { label: `Run ${name}`, prompt: `Start the ${name} stage on the current code.`, icon: 'shield-check' };
    }
    return {
      label: 'Run code checks',
      prompt: `Run the outdated code checks (${dueChecks.map((check) => check.name).join(', ')}).`,
      icon: 'shield-check',
    };
  };

  // Review gate blocks Apply (unless explicitly overridden).
  if (detail.reviewGate && !detail.reviewOverride) {
    const first: SuggestedPrompt = !detail.review
      ? { label: 'Start Review', prompt: 'Start the Review stage to review the specs and unblock Apply.', icon: 'scan-search' }
      : detail.review.verdict === 'REVISE'
        ? { label: 'Fix review findings', prompt: 'Summarize the blocking findings in review.md and delegate fixing them so we can re-run Review.', icon: 'wrench' }
        : { label: 'Apply review changes', prompt: 'Check the remaining changes requested in review.md and delegate applying them so Apply can unlock.', icon: 'wrench' };
    const third: SuggestedPrompt | null = detail.review && reviewAction?.enabled && !reviewAction.running
      ? { label: 'Re-run Review', prompt: 'Run the Review stage again to verify the updated specs.', icon: 'scan-search' }
      : openPrReady
        ? { label: 'Open specs PR', prompt: 'Start Open PR to commit the specs and open or update the pull request.', icon: 'git-pull-request' }
        : { label: 'Check spec consistency', prompt: 'Cross-check proposal.md, design.md, and the delta specs for any inconsistencies.', icon: 'shield-check' };
    return collect([...urgent, first, STATUS_UPDATE, third]);
  }

  // Propose phase (before tasks.md exists).
  if (detail.step === 'Propose') {
    if (detail.next?.name === 'Review') {
      if (reviewAction?.running) {
        return collect([
          ...urgent,
          STATUS_UPDATE,
          { label: 'Check Review progress', prompt: 'Check how the running Review session is doing and whether it needs anything from me.', icon: 'hourglass' },
          openPrReady ? { label: 'Open specs PR', prompt: 'Start Open PR to commit the specs and open or update the pull request.', icon: 'git-pull-request' } : null,
        ]);
      }
      return collect([
        ...urgent,
        { label: 'Start Review', prompt: 'Start the Review stage to review the proposal, design, and delta specs and write tasks.md.', icon: 'scan-search' },
        STATUS_UPDATE,
        openPrReady
          ? { label: 'Open specs PR', prompt: 'Start Open PR to commit the specs and open or update the pull request.', icon: 'git-pull-request' }
          : { label: 'Check spec consistency', prompt: 'Cross-check proposal.md, design.md, and the delta specs for any gaps before Review.', icon: 'shield-check' },
      ]);
    }

    if (proposeAction?.running) {
      return collect([
        ...urgent,
        STATUS_UPDATE,
        { label: 'Check Propose progress', prompt: 'Check how the running Propose session is doing and whether it needs anything from me.', icon: 'hourglass' },
        { label: 'Check open questions', prompt: 'Check if the current proposal and specs have any gaps or open questions.', icon: 'file-text' },
      ]);
    }

    return collect([
      ...urgent,
      {
        label: hasProposal ? 'Continue Propose' : 'Start Propose',
        prompt: hasProposal
          ? 'Continue the Propose stage to finish the proposal, delta specs, and design.'
          : 'Start the Propose stage for this change.',
        icon: 'play',
      },
      STATUS_UPDATE,
      { label: 'Check target repos', prompt: 'Check which code repos this change should target and whether they are set up.', icon: 'git-branch' },
    ]);
  }

  // Apply phase (tasks exist, not yet archived).
  const tasks = detail.tasks;
  const allTasksDone = !!tasks && tasks.total > 0 && tasks.done === tasks.total;
  const remaining = tasks ? Math.max(0, tasks.total - tasks.done) : 0;

  // Sync needs every task done and every code repo's pull request merged; Archive needs Sync to have run.
  const codeRepos = (repos?.repos ?? []).filter((repo) => !repo.self);
  const codeMerged = !!repos && codeRepos.every((repo) => repo.pr?.state?.toUpperCase() === 'MERGED');
  const syncReady = allTasksDone && codeMerged && !!syncAction?.enabled && !syncAction.running;
  const syncDone = !syncAction || (!!syncAction.lastRun && !syncAction.running);
  const syncPrompt: SuggestedPrompt | null = syncReady && !syncAction?.lastRun
    ? { label: 'Sync specs', prompt: 'Start the Sync stage to merge the delta specs into openspec/specs/.', icon: 'layers' }
    : null;
  const unmerged = codeRepos.filter((repo) => repo.pr?.state?.toUpperCase() !== 'MERGED');
  const mergePrompt: SuggestedPrompt | null = allTasksDone && repos && unmerged.length > 0
    ? { label: 'Check PR merges', prompt: `These code repos have a pull request that is not merged yet: ${unmerged.map((repo) => repo.name).join(', ')}. Check where each one stands and what blocks merging.`, icon: 'git-pull-request' }
    : null;
  const extras = [
    localEnvReady ? { label: 'Start Local env', prompt: 'Start the Local env stage so I can try the change locally.', icon: 'terminal' as const } : null,
    openPrReady ? { label: 'Open / update PR', prompt: 'Start Open PR to open or update the pull request for this change.', icon: 'git-pull-request' as const } : null,
  ];

  // Ready to archive (verify written or schema has no verify step): before Sync the checks, then Sync, then Archive;
  // once Archive is next (Sync finished, or no Sync to do and no check due) the checks are behind the change.
  const archiveNext = detail.next?.name === 'Archive';
  if (archiveNext || detail.next?.name === 'Sync' || (!!detail.next?.checks && allTasksDone)) {
    const archive: SuggestedPrompt | null = syncDone && archiveAction?.enabled && !archiveAction.running
      ? { label: 'Archive change', prompt: 'Start the Archive stage to archive this change.', icon: 'archive' }
      : null;
    return collect([
      ...urgent,
      archiveNext ? archive : null,
      archiveNext ? null : checksPrompt(),
      mergePrompt,
      syncPrompt,
      archiveNext ? null : archive,
      STATUS_UPDATE,
      ...extras,
      finished.length >= 2 ? { label: 'Archive finished sessions', prompt: 'Archive the finished stage sessions for this change.', icon: 'archive' } : null,
    ]);
  }

  // Apply currently running.
  if (applyAction?.running) {
    return collect([
      ...urgent,
      STATUS_UPDATE,
      { label: 'Check Apply progress', prompt: 'Check how the running Apply session is progressing on the tasks.', icon: 'hourglass' },
      allTasksDone
        ? checksPrompt() ?? { label: 'Check verification status', prompt: 'Check what still needs to be verified before archiving.', icon: 'circle-check' }
        : { label: "What's left?", prompt: 'List the remaining tasks and flag any risks or blockers.', icon: 'list-checks' },
    ]);
  }

  // All tasks ticked, ready to verify.
  if (allTasksDone) {
    return collect([
      ...urgent,
      { label: 'Verify the change', prompt: 'Run Apply to verify the completed implementation against the specs and write verify.md.', icon: 'circle-check' },
      STATUS_UPDATE,
      checksPrompt()
        ?? (localEnvReady ? { label: 'Start Local env', prompt: 'Start the Local env stage so I can test the change locally before archiving.', icon: 'terminal' } : null)
        ?? (openPrReady ? { label: 'Open / update PR', prompt: 'Start Open PR to open or update the pull request for this change.', icon: 'git-pull-request' } : null),
      mergePrompt,
      syncPrompt,
      ...extras,
    ]);
  }

  // Ready to apply (0/N tasks done).
  if (!tasks || tasks.done === 0) {
    return collect([
      ...urgent,
      { label: 'Start Apply', prompt: 'Start the Apply stage to implement the tasks in tasks.md.', icon: 'play' },
      STATUS_UPDATE,
      openPrReady
        ? { label: 'Open specs PR', prompt: 'Start Open PR to open or update the pull request for this change.', icon: 'git-pull-request' }
        : { label: 'Check target repos', prompt: 'Verify the target code repos and branches are ready before starting Apply.', icon: 'git-branch' },
    ]);
  }

  // Partially applied (0 < done < total).
  return collect([
    ...urgent,
    {
      label: `Continue Apply (${remaining} left)`,
      prompt: `Continue the Apply stage for the remaining ${remaining} task${remaining === 1 ? '' : 's'}.`,
      icon: 'play',
    },
    STATUS_UPDATE,
    checksPrompt()
      ?? (localEnvReady ? { label: 'Start Local env', prompt: 'Start the Local env stage so I can try the change locally.', icon: 'terminal' } : null)
      ?? { label: 'Update specs or tasks', prompt: 'Check if the specs or tasks need updating based on what Apply changed so far.', icon: 'pencil' },
    ...extras,
  ]);
}

/**
 * Deterministic suggested prompts (up to 5) for the OpenSpec workspace Workspace Master,
 * driven by active/archived changes and live sessions across the workspace.
 */
export function workspaceMasterSuggestions(input: {
  changes: ChangeSummary[];
  archivedCount: number;
  sessions: SessionSummary[];
  selfId?: string;
}): SuggestedPrompt[] {
  const { changes, archivedCount, selfId } = input;
  const peers = input.sessions.filter((session) => isLiveSession(session, selfId));

  if (changes.length === 0) {
    return collect([
      START_NEW_CHANGE,
      { label: 'Summarize workspace specs', prompt: 'Summarize the existing specs in openspec/specs/ and the current workspace setup.', icon: 'file-text' },
      archivedCount > 0
        ? { label: 'Review recent changes', prompt: 'Summarize the most recently archived changes in this workspace.', icon: 'clock' }
        : { label: 'Check code repos', prompt: 'Read REPOS.md and tell me which code repos this OpenSpec workspace works with, and whether each one has a checkout on this machine.', icon: 'git-branch' },
    ]);
  }

  const failed = peers.filter((session) => launchedState(session) === 'error');
  const waiting = peers.filter(waitsForUser);
  const running = peers.filter((session) => launchedState(session) === 'running');
  const finishedStages = peers.filter((session) => !leadRole(session) && launchedState(session) === 'idle' && !!session.lastTurnEndedAt);

  const blockedByReview = changes.filter((change) => change.review && !change.review.passed);
  const readyToArchive = changes.filter((change) => /ready to archive/i.test(change.label));
  const readyToApply = changes.filter((change) => change.label === 'Ready to apply' && (!change.review || change.review.passed));

  const statusPrompt: SuggestedPrompt = changes.length === 1
    ? {
        label: `Where does ${changes[0]!.name} stand?`,
        prompt: `Check the status of ${changes[0]!.name} and summarize where it stands and what comes next.`,
        icon: 'activity',
      }
    : {
        label: 'Workspace status',
        prompt: 'Give me a status overview of all active changes, what is moving, and what needs my attention first.',
        icon: 'activity',
      };

  const nextActionPrompt = (): SuggestedPrompt | null => {
    if (blockedByReview.length === 1) {
      const name = blockedByReview[0]!.name;
      return {
        label: `Unblock ${name} review`,
        prompt: `Ask the ${name} Change Master to summarize the review findings and address them.`,
        icon: 'scan-search',
      };
    }
    if (blockedByReview.length > 1) {
      return {
        label: 'Unblock reviews',
        prompt: `Check the changes blocked by review (${blockedByReview.map((change) => change.name).join(', ')}) and tell me what needs fixing.`,
        icon: 'scan-search',
      };
    }
    if (readyToArchive.length === 1) {
      const name = readyToArchive[0]!.name;
      return {
        label: `Archive ${name}`,
        prompt: `Ask the ${name} Change Master to archive ${name} if everything is verified and merged.`,
        icon: 'archive',
      };
    }
    if (readyToArchive.length > 1) {
      return {
        label: 'Archive finished changes',
        prompt: `Check which finished changes (${readyToArchive.map((change) => change.name).join(', ')}) are ready to archive.`,
        icon: 'archive',
      };
    }
    if (readyToApply.length === 1) {
      const name = readyToApply[0]!.name;
      return {
        label: `Start Apply on ${name}`,
        prompt: `Ask the ${name} Change Master to start the Apply stage.`,
        icon: 'play',
      };
    }
    if (readyToApply.length > 1) {
      return {
        label: 'Kick off ready changes',
        prompt: `Which changes are ready to apply (${readyToApply.map((change) => change.name).join(', ')})? Help me decide which to start next.`,
        icon: 'play',
      };
    }
    if (running.length > 0) {
      return {
        label: 'Check active work',
        prompt: 'Check on the sessions currently running across the workspace and report their progress.',
        icon: 'hourglass',
      };
    }
    return null;
  };

  return collect([
    failed.length > 0
      ? {
          label: failed.length === 1 ? 'Check failed session' : 'Check failed sessions',
          prompt: 'Check the failed or interrupted sessions across the workspace and tell me which ones to retry.',
          icon: 'rotate-cw',
        }
      : null,
    waiting.length > 0
      ? {
          label: 'What needs my input?',
          prompt: 'Which changes and sessions are waiting for my input right now, and what decisions do they need?',
          icon: 'message-circle-question',
        }
      : null,
    statusPrompt,
    nextActionPrompt(),
    finishedStages.length >= 3
      ? {
          label: 'Clean up finished sessions',
          prompt: 'Archive the finished stage sessions across the workspace that are no longer needed.',
          icon: 'archive',
        }
      : null,
    START_NEW_CHANGE,
    { label: 'What should I focus on?', prompt: 'Look across all active changes and recommend what I should focus on next.', icon: 'target' },
  ]);
}
