import type { ChangeReport } from '@howlness/protocol';
import type { ChangeRow } from './changeRow';
import type { GraphNext } from './changeGraph';
import { askedHere } from './needs';

/**
 * What the Overview says about a change in one line, and the one button for what to do now. One order everywhere: what
 * waits for the user, what runs, then the ranked next steps the engine sends (a conflict, review comments, failing checks,
 * the next stage). Everything that is not the button goes behind "Other steps".
 */
export type NowTone = 'needs' | 'error' | 'running' | '';

export interface ChangeNow {
  line: string;
  tone: NowTone;
  /** The button: a session to open, or the next step to start; null when there is nothing to press. */
  button: { kind: 'session'; label: string; sessionId: string } | { kind: 'step'; label: string; step: GraphNext } | null;
  others: GraphNext[];
}

export const canStart = (step: GraphNext): boolean => !!(step.stage || step.runsChecks || step.running || step.prompt);

export function changeNow(input: { row: ChangeRow | null; steps: GraphNext[]; /** GitHub and the checks have answered. */ settled: boolean; report: ChangeReport | null; archived?: boolean; /** The session on screen: what waits or works there needs no button to get to it. */ openId?: string | null }): ChangeNow {
  const { row, steps } = input;
  if (input.archived) return { line: '', tone: '', button: null, others: [] };
  const session = row?.session ?? null;
  const show = (label: string): ChangeNow['button'] => (session && !askedHere(session, input.openId ?? null) ? { kind: 'session', label, sessionId: session.id } : null);
  if (row?.group === 'needs' && session) {
    if (row.tone === 'error') return { line: row.line, tone: 'error', button: show('Show what happened'), others: steps };
    return session.awaitsApproval
      ? { line: 'Waiting for your approval', tone: 'needs', button: show('Review'), others: steps }
      : { line: 'Waiting for your answer', tone: 'needs', button: show('Answer'), others: steps };
  }
  if (row?.group === 'working' && session) {
    return { line: row.line, tone: 'running', button: show('Show'), others: steps.filter((step) => step.running?.sessionId !== session.id) };
  }
  // A step offered before GitHub answered can be the wrong one a moment later: say that it is being read instead.
  if (!input.settled) return { line: 'Checking where it stands…', tone: '', button: null, others: [] };
  const blocked = [...(input.report?.repos ?? []), ...(input.report?.specs ? [input.report.specs] : [])].find((repo) => repo.notStarted && repo.pr?.state === 'OPEN');
  const lead = steps.find(canStart) ?? null;
  const others = steps.filter((step) => step !== lead);
  const button = lead ? { kind: 'step' as const, label: lead.label, step: lead } : null;
  if (blocked) return { line: `Checks did not start in ${blocked.name}: ${blocked.notStarted}`, tone: 'error', button, others };
  if (lead) return { line: lead.reason || 'Ready for the next step', tone: lead.prompt ? 'needs' : '', button, others };
  const waiting = steps[0];
  return { line: waiting ? waiting.reason || waiting.label : 'Nothing left to start', tone: '', button: null, others };
}
