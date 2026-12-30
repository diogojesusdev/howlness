import { builtinCheck, type ChangeDetail, type ChangeNextSteps, type ChangePrComments, type ChangePrCommentsEntry, type ChangeReport } from '@howlness/protocol';
import { SvelteMap } from 'svelte/reactivity';
import { api } from './api';
import { rememberChangeReport } from './changeReportCache';
import { fetchChange, openStageDraft, startChecks, startNext } from './openspec/openspec.svelte';
import { fetchPrCode, triagePrComments } from './openspec/envApi';
import type { GraphNext } from './openspec/changeGraph';
import { ciFixPrompt, recheckRepoAction, recheckStage, stageSteps, type RepoAction } from './statusActions';
import { chatStore } from './store.svelte';

/**
 * What a click on a `howl-status` card's action does. Every action names its workspace and change explicitly (a card can
 * sit in a session of another change, or in a Master), reads the current state first and stops with a plain reason when
 * the target moved. It only reuses what the app already does elsewhere: the triage picker and session of a pull request,
 * a stage's editable draft or the Checks session, and a new session's editable composer.
 */
const store = chatStore();

const changePath = (scopeId: string, change: string) => `/api/scopes/${encodeURIComponent(scopeId)}/openspec/changes/${encodeURIComponent(change)}`;

/** Triage sessions started from a card, by workspace, change and target, so a second click opens the first one. */
const triaged = new SvelteMap<string, string>();
const triageKey = (scopeId: string, change: string, key: string) => `${scopeId}\n${change}\n${key}`;

/** The triage session a card already started for this pull request, while it exists. */
export function triageSession(scopeId: string, change: string, key: string): string | null {
  const id = triaged.get(triageKey(scopeId, change, key));
  return id && store.session(id) ? id : null;
}

/** The report as it stands now (no cache), remembered for the next card that opens on it. */
export async function readReport(scopeId: string, change: string): Promise<ChangeReport> {
  const report = await api.get<ChangeReport>(`${changePath(scopeId, change)}/report`);
  rememberChangeReport(scopeId, change, report);
  return report;
}

/** The engine's ranked stage steps for the change, with the detail that gates them (read fresh: a gate or a running session moves often). */
export async function readStageSteps(scopeId: string, change: string): Promise<{ steps: GraphNext[]; detail: ChangeDetail }> {
  const [next, detail] = await Promise.all([
    api.get<ChangeNextSteps>(`${changePath(scopeId, change)}/next-steps`),
    fetchChange(scopeId, change, { fresh: true }),
  ]);
  return { steps: stageSteps(next, detail, change), detail };
}

/** A repo action whose target was confirmed on a fresh read. `entry` is that pull request's comments entry, when it matched. */
export interface ConfirmedRepoAction {
  action: RepoAction;
  report: ChangeReport;
  entry: ChangePrCommentsEntry | null;
}

/**
 * Reads the report and the pull requests again and confirms the action still points at the same open pull request.
 * Null (after saying why) when it does not; the fresh report goes to `onFresh` either way so the card shows it.
 */
export async function confirmRepoAction(scopeId: string, change: string, action: RepoAction, onFresh: (report: ChangeReport) => void): Promise<ConfirmedRepoAction | null> {
  const report = await readReport(scopeId, change);
  onFresh(report);
  const checked = recheckRepoAction(action, report, change);
  if (!checked.ok) {
    store.toast('warn', checked.reason);
    return null;
  }
  const prs = await api.get<ChangePrComments>(`${changePath(scopeId, change)}/pr-comments`).catch(() => null);
  const found = prs?.prs.find((item) => item.name === checked.value.repo) ?? null;
  const entry = found && found.pr?.number === checked.value.pr ? found : null;
  if (action.kind === 'triage' && !entry) {
    store.toast('warn', `Could not confirm the comments of #${action.pr} in ${action.repo} just now. Nothing was started.`);
    return null;
  }
  return { action: checked.value, report, entry };
}

/** Lines of a file in the pull request's checkout, for the triage picker. */
export const prCode = (scopeId: string, change: string, name: string) => (file: string, from: number, to: number) => fetchPrCode(scopeId, change, name, file, from, to);

/** Starts the read-only triage session of the picked comments, tagged with the change, and opens it. */
export async function startTriage(scopeId: string, change: string, confirmed: ConfirmedRepoAction, ids: string[]): Promise<void> {
  const key = triageKey(scopeId, change, confirmed.action.key);
  const known = triaged.get(key);
  if (known && store.session(known)) {
    await store.openSession(scopeId, known);
    return;
  }
  const since = store.navEpoch;
  const session = await triagePrComments(scopeId, change, confirmed.entry!.name, ids);
  triaged.set(key, session.id);
  store.upsertSession(session);
  await store.openSession(scopeId, session.id, 'expand', since);
}

/**
 * Fix CI: a new session of the change with the fix prompt in its composer. Nothing is sent: the user reads and edits it,
 * and the prompt itself asks before pushing.
 */
export function draftCiFix(scopeId: string, change: string, confirmed: ConfirmedRepoAction): void {
  const { action, report, entry } = confirmed;
  const prompt = ciFixPrompt({ change, action, readAt: report.readAt, checkout: entry?.dir ?? null });
  store.newSessionIn(scopeId, { change, stage: null, subject: `Fix CI · ${action.repo} #${action.pr}` });
  store.prefillComposer(null, prompt);
}

/**
 * A stage step: confirmed against a fresh ranking, then run the way the Overview runs it: a working session opens, the
 * due code checks start in one Checks session, a code check starts there too, and any other stage opens its draft.
 */
export async function runStageStep(scopeId: string, change: string, step: GraphNext): Promise<void> {
  const { steps, detail } = await readStageSteps(scopeId, change);
  const checked = recheckStage(step, steps);
  if (!checked.ok) {
    store.toast('warn', checked.reason);
    return;
  }
  const current = checked.value;
  if (current.running && store.session(current.running.sessionId)) {
    await store.openSession(scopeId, current.running.sessionId);
    return;
  }
  if (current.runsChecks) await startNext(scopeId, detail);
  else if (current.stage && builtinCheck(current.stage)) await startChecks(scopeId, detail, [current.stage]);
  else if (current.stage) await openStageDraft(scopeId, change, current.stage);
  else store.toast('info', current.reason || `${current.label} cannot start right now.`);
}
