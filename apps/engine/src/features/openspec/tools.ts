import type { ChangeLog, Question, Scope, SessionSummary, TimelineItem } from '@howlness/protocol';
import type { OpenSpecBridge } from '../../pi/tools.js';
import { findChange, listChanges } from './changes.js';
import { changeDigest, oneLine, storeDigest } from './digest.js';
import { APP_MESSAGE_PREFIX } from './prompt.js';
import type { StageRunner } from './runner.js';
import { readSchema } from './schema.js';
import { correctionError, correctionOf, CORRECTION_TOOL_RESULT, DECISION_TOOL_RESULT, matchQuestion, type OpenSpecLog } from './log.js';
import { visibleStages, type StageDef } from './stages.js';

/**
 * What a session in an OpenSpec root can do through `openspec_status` and
 * `openspec_run_stage` (the PI tools themselves live in pi/tools.ts). Every
 * rule the buttons follow applies here too: the runner refuses with the gate's
 * reason, and the agent gets that reason as the tool result.
 */

const NAME_MAX = 60;
const NOTES_MAX = 4000;

/** Which turn each session is in, so a session starts at most one stage per turn. */
export class TurnTracker {
  #turn = new Map<string, string>();
  #claimed = new Map<string, string>();

  /** A turn of `sessionId` started (`run.start`). */
  started(sessionId: string, runId: string): void {
    this.#turn.set(sessionId, runId);
  }

  /**
   * Claims the turn's one stage, or returns false when it is taken. Claimed
   * before the start is awaited: PI runs the tool calls of one message in
   * parallel, so two calls must not both see a free turn.
   */
  claim(sessionId: string): boolean {
    const turn = this.#turn.get(sessionId) ?? `no-turn:${sessionId}`;
    if (this.#claimed.get(sessionId) === turn) return false;
    this.#claimed.set(sessionId, turn);
    return true;
  }

  /** The stage did not start: the turn may try again. */
  release(sessionId: string): void {
    this.#claimed.delete(sessionId);
  }

  forget(sessionId: string): void {
    this.#turn.delete(sessionId);
    this.#claimed.delete(sessionId);
  }
}

export const SECOND_STAGE = 'A stage was already started in this turn, so this one was not. Start one stage per turn: end your turn now, '
  + 'and start the next one when the result of the first arrives.';

export function openspecBridge(deps: {
  runner: StageRunner;
  turns: TurnTracker;
  /** The scope as it is now (its OpenSpec info can change). */
  scope: () => Scope | null;
  /** The session the tools belong to. */
  sessionId: string;
  /** Its tag: the default change of both tools. */
  change: string | null;
  /** Every stage the folder can run, custom ones included (default: the built-ins). */
  stages?: () => StageDef[];
  /** The questions, decisions and corrections of a change, for the digest. */
  changeLog?: (scope: Scope, root: string, change: string) => Promise<ChangeLog>;
  /** The change log: `record_decision` and `record_correction` write it. */
  log?: {
    log: OpenSpecLog;
    /** This session's `ask_user` questions. */
    questions: () => Question[];
    /** The stage this session runs (its tag), or null. */
    stage: string | null;
    /** Something was recorded for the change: tell the UI. */
    notify: (change: string) => void;
  };
}): OpenSpecBridge {
  const stageList = () => visibleStages(deps.stages?.() ?? undefined);
  const where = () => {
    const scope = deps.scope();
    const root = scope?.openspec?.root;
    if (!scope || !root) throw new Error('this folder is no longer an OpenSpec root');
    return { scope, root, schema: readSchema(root) };
  };
  const active = async (root: string) => (await listChanges(root, readSchema(root))).changes;
  const unknownChange = async (root: string, change: string) => {
    const names = (await active(root)).map((item) => item.id).sort((a, b) => a.localeCompare(b));
    return `No change named "${change}". Active changes: ${names.join(', ') || 'none'}.`;
  };

  return {
    change: deps.change,
    stages: stageList().map((stage) => stage.name),

    async status({ change }) {
      try {
        const { scope, root, schema } = where();
        const wanted = change ?? deps.change;
        if (!wanted || wanted === '*') {
          return storeDigest({
            label: scope.openspec?.storeId ? `store "${scope.openspec.storeId}"` : `folder ${scope.label}`,
            schema: scope.openspec?.schema ?? null,
            changes: await active(root),
            sessionsOf: (name) => deps.runner.changeSessions(scope.id, name),
          });
        }
        let detail;
        try {
          detail = await deps.runner.detail(scope, root, schema, wanted);
        } catch (error) {
          if ((error as { status?: number }).status === 404) return unknownChange(root, wanted);
          throw error;
        }
        const checks = await deps.runner.checks(scope, root, schema, wanted);
        const log = deps.changeLog ? await deps.changeLog(scope, root, detail.name).catch(() => null) : null;
        return changeDigest({ detail, checks: checks.checks, code: checks.code, self: deps.sessionId, log });
      } catch (error) {
        return `Could not read the OpenSpec state: ${error instanceof Error ? error.message : String(error)}`;
      }
    },

    async runStage(input) {
      const stages = stageList();
      const stage = stages.find((item) => item.name.toLowerCase() === input.stage.trim().toLowerCase());
      if (!stage) return `Not started: "${input.stage}" is not a stage. Stages: ${stages.map((item) => item.name).join(', ')}.`;
      const name = oneLine(input.name, NAME_MAX);
      if (!name) return 'Not started: pass a short `name` (up to 60 characters) that says what the session is for, then call openspec_run_stage again.';
      const change = input.change ?? deps.change;
      if (!change) return 'Not started: say which change with `change` (openspec_status with change "*" lists them).';
      if (!deps.turns.claim(deps.sessionId)) return SECOND_STAGE;
      let started = false;
      try {
        const { scope, root, schema } = where();
        const notes = typeof input.notes === 'string' ? input.notes.trim().slice(0, NOTES_MAX) : '';
        let session: SessionSummary;
        try {
          session = await deps.runner.start(scope, root, schema, change, stage.name, {
            notes: notes ? `Notes from the orchestrator:\n${notes}` : undefined,
            title: name,
            launchedBy: deps.sessionId,
            coordinated: true,
          });
        } catch (error) {
          if ((error as { status?: number }).status === 404 && /No change/i.test(String((error as Error).message))) return `Not started: ${await unknownChange(root, change)}`;
          throw error;
        }
        started = true;
        return `Started ${stage.name} for ${change} as session ${session.id} ("${session.title}"). It works on its own and asks the user its own questions. `
          + 'End your turn now: when it finishes, its last message arrives as the next message.';
      } catch (error) {
        return `Not started: ${error instanceof Error ? error.message : String(error)}`;
      } finally {
        if (!started) deps.turns.release(deps.sessionId);
      }
    },

    ...(deps.log ? logTools(deps.log, { where, change: deps.change, sessionId: deps.sessionId, unknownChange }) : {}),
  };
}

/** `record_decision` and `record_correction`: both write howlness's log of the change, never the store. */
function logTools(
  log: NonNullable<Parameters<typeof openspecBridge>[0]['log']>,
  context: {
    where: () => { scope: Scope; root: string };
    change: string | null;
    sessionId: string;
    unknownChange: (root: string, change: string) => Promise<string>;
  },
): Pick<OpenSpecBridge, 'recordDecision' | 'recordCorrection'> {
  /** The change a call is about, or the text to return instead. */
  const target = async (wanted: string | undefined): Promise<{ scope: Scope; change: string } | string> => {
    const { scope, root } = context.where();
    const change = wanted ?? context.change;
    if (!change) return 'Not recorded: say which change with `change` (openspec_status with change "*" lists them).';
    const entry = findChange(root, change);
    if (!entry) return `Not recorded: ${await context.unknownChange(root, change)}`;
    return { scope, change: entry.name };
  };
  return {
    async recordDecision(input) {
      try {
        const decision = input.decision.trim();
        if (!decision) return 'Not recorded: the decision is empty. Call record_decision again with the decision.';
        const found = await target(input.change);
        if (typeof found === 'string') return found;
        const question = matchQuestion(log.questions(), input.question);
        log.log.recordDecision(found.scope.id, {
          change: found.change,
          stage: log.stage,
          sessionId: context.sessionId,
          questionId: question?.id ?? null,
          question: question ? null : input.question ?? null,
          text: decision,
          reason: input.reason ?? null,
        });
        log.notify(found.change);
        return DECISION_TOOL_RESULT;
      } catch (error) {
        return `Not recorded: ${error instanceof Error ? error.message : String(error)}`;
      }
    },
    async recordCorrection(input) {
      try {
        const correction = correctionOf(input.args);
        if (!correction) return correctionError();
        const found = await target(input.change);
        if (typeof found === 'string') return found;
        log.log.recordCorrection(found.scope.id, { ...correction, change: found.change, stage: log.stage, sessionId: context.sessionId });
        log.notify(found.change);
        return CORRECTION_TOOL_RESULT;
      } catch (error) {
        return `Not recorded: ${error instanceof Error ? error.message : String(error)}`;
      }
    },
  };
}

/** The text of the last thing a session said. */
export function lastAssistantText(items: TimelineItem[]): string {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.kind === 'assistant' && item.text.trim()) return item.text.trim();
  }
  return '';
}

/** Whether the turn that just ended was asked for by an orchestrator (its last user message came from one). */
export function lastAskedByOrchestrator(items: TimelineItem[]): boolean {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.kind === 'user') return item.from === 'orchestrator';
  }
  return false;
}

/**
 * The items of the turn that ended when the transcript had `upTo` items, read
 * again a moment later: what landed since then counts until the next user
 * message (a queued message may already have started the next turn).
 */
export function turnItems(fresh: TimelineItem[], upTo: number): TimelineItem[] {
  const later = fresh.slice(upTo);
  const next = later.findIndex((item) => item.kind === 'user');
  return [...fresh.slice(0, upTo), ...(next < 0 ? later : later.slice(0, next))];
}

const REPORT_TEXT_MAX = 2500;

/** What the orchestrator hears when a session it started or messaged ends its turn. */
export function childReport(input: {
  child: SessionSummary;
  change: string;
  reason: 'done' | 'error' | 'aborted';
  error?: string | null;
  last: string;
  digest: string;
}): string {
  const { child } = input;
  const what = child.openspec?.stage ? `The ${child.openspec.stage} session` : 'The session';
  const how = input.reason === 'done'
    ? (child.hasQuestions ? 'stopped and waits for the user\'s answer' : 'finished its turn')
    : input.reason === 'aborted' ? 'was stopped by the user' : `failed: ${oneLine(input.error ?? 'unknown error', 300)}`;
  const last = input.last ? input.last.slice(0, REPORT_TEXT_MAX) + (input.last.length > REPORT_TEXT_MAX ? '…' : '') : '(it wrote no final message)';
  return [
    `${APP_MESSAGE_PREFIX} ${what} "${child.title}" (\`${child.id}\`) of change ${input.change} ${how}.`,
    `Its last message:\n${last.split('\n').map((line) => `> ${line}`).join('\n')}`,
    input.digest,
  ].join('\n\n');
}
