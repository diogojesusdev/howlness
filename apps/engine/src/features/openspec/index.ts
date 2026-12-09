import type { ChangeLog, Scope, SessionSummary } from '@howlness/protocol';
import type { ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import type { SettingsStore } from '../../config.js';
import type { SessionHost, SessionRecord } from '../../sessions.js';
import type { EventHub } from '../../ws.js';
import { OpenSpecCli } from './cli.js';
import { OpenSpecDetector } from './detect.js';
import { changeDetail } from './changes.js';
import { buildChangeLog, OpenSpecLog } from './log.js';
import { OpenSpecVersionService } from './versions.js';
import { changeDigest } from './digest.js';
import { openspecGuidance, openspecStoreNote, orchestratorInstruction } from './prompt.js';
import { registerRoutes } from './routes.js';
import { StageRunner } from './runner.js';
import { readSchema } from './schema.js';
import { OpenSpecState } from './state.js';
import { childReport, lastAskedByOrchestrator, lastAssistantText, openspecBridge, TurnTracker, turnItems } from './tools.js';

/** A tagged session's turn as it was when it ended. */
interface TurnEnd {
  askedByOrchestrator: boolean;
  summary: SessionSummary;
  /** Transcript length at the end of the turn. */
  upTo: number;
}

const SESSION_EVENT_DEBOUNCE_MS = 250;
/** The final assistant item lands right around `run.end`: read the transcript a moment later. */
const REPORT_DELAY_MS = 150;

type FeatureSessions = Pick<
  SessionHost,
  'create' | 'summaries' | 'summary' | 'record' | 'chat' | 'message' | 'addPromptContributor' | 'addToolHostContributor'
>;

const isOrchestratorOf = (record: SessionRecord | null, scopeId: string, change: string): record is SessionRecord =>
  !!record && record.kind === 'orchestrator' && record.scopeId === scopeId && !record.archivedAt
  && !!record.openspec && record.openspec.stage === null && record.openspec.change === change;

/**
 * The OpenSpec feature. Core code never imports anything from this folder
 * except this one call from main.ts; it reaches the core only through
 * generic hooks (`ScopeStore.use`, the router, the event hub's `subscribe`,
 * `SessionHost.addPromptContributor`, `SessionHost.addToolHostContributor`
 * and the session's optional `openspec` tag).
 */
export function registerOpenSpec(
  server: ApiServer,
  deps: {
    scopes: ScopeStore;
    hub: EventHub;
    settings: SettingsStore;
    sessions: FeatureSessions;
  },
): { dispose: () => void; runner: StageRunner; state: OpenSpecState; log: OpenSpecLog } {
  const cli = new OpenSpecCli({ configured: () => deps.settings.get().openspec?.cliPath ?? null });
  const publish = (scopeId: string, change: string | null) => {
    const scope = deps.scopes.get(scopeId);
    deps.hub.publish({ type: 'openspec.changed', sessionId: '', scopeId, change, openspec: scope?.openspec ?? null });
  };
  const detector = new OpenSpecDetector({ onChange: publish, cli: () => cli.cached });
  const state = new OpenSpecState({ library: () => deps.settings.get().openspec?.customStages });
  const log = new OpenSpecLog();
  const versions = new OpenSpecVersionService(cli);
  const runner = new StageRunner({ sessions: deps.sessions, state, settings: deps.settings });
  /** The questions, decisions and corrections of a change. */
  const changeLog = async (scope: Scope, root: string, change: unknown): Promise<ChangeLog> => {
    const files = await changeDetail(root, readSchema(root), change);
    const entries = log.entries(scope.id, files.name);
    return buildChangeLog({
      change: files.name,
      sessions: runner.changeSessions(scope.id, files.name),
      questionsOf: (id) => deps.sessions.chat(id).questions,
      decisions: entries.decisions,
      corrections: entries.corrections,
      stages: state.stages(scope.id),
      currentStep: files.stepIndex,
    });
  };
  const turns = new TurnTracker();

  deps.scopes.use({
    decorate: (scope) => {
      const info = detector.info(scope);
      if (!info) return scope;
      // The CLI is probed once, in the background, the first time a root is seen.
      if (!cli.cached) void cli.info();
      return { ...scope, openspec: info };
    },
    removed: (id) => {
      detector.remove(id);
      state.remove(id);
      log.remove(id);
    },
  });

  // A change's orchestrator gets its instruction; tagged sessions hear about
  // their change; other sessions in a root get one line.
  const dropContributor = deps.sessions.addPromptContributor(({ record, scope }) => {
    const info = scope?.openspec;
    if (!info) return null;
    if (record.openspec && record.openspec.stage === null && record.kind === 'orchestrator') {
      return orchestratorInstruction(info, record.openspec.change, { tools: record.backend !== 'copilot' });
    }
    return record.openspec ? openspecGuidance(info, record.openspec) : openspecStoreNote(info);
  });

  // Every session in an OpenSpec root gets openspec_status and openspec_run_stage.
  const dropTools = deps.sessions.addToolHostContributor(({ record, scope }) => {
    if (!scope?.openspec) return null;
    return {
      openspec: openspecBridge({
        runner,
        turns,
        scope: () => deps.scopes.get(record.scopeId),
        sessionId: record.id,
        change: record.openspec?.change ?? null,
        stages: () => state.stages(record.scopeId),
        changeLog,
        log: {
          log,
          questions: () => deps.sessions.chat(record.id).questions,
          stage: record.openspec?.stage ?? null,
          notify: (change) => publish(record.scopeId, change),
        },
      }),
    };
  });

  /**
   * A tagged session ended its turn: tell the change's orchestrator when it
   * started that session or asked for that turn, with the session's last
   * message and the change's state (MAI's "a session you started finished").
   * `turn` is captured when the turn ended, before a queued message can start
   * the next one; only the final text is read again a moment later.
   */
  const report = async (sessionId: string, reason: 'done' | 'error' | 'aborted', error: string | null, turn: TurnEnd) => {
    const record = deps.sessions.record(sessionId);
    const tag = record?.openspec;
    if (!record || !tag || (tag.stage === null && record.kind === 'orchestrator')) return;
    const launcher = record.launchedBy ? deps.sessions.record(record.launchedBy) : null;
    let target: SessionRecord | null = isOrchestratorOf(launcher, record.scopeId, tag.change) ? launcher : null;
    if (!target && turn.askedByOrchestrator) {
      const found = runner.orchestratorOf(record.scopeId, tag.change);
      target = found ? deps.sessions.record(found.id) : null;
    }
    if (!target || target.id === sessionId) return;
    const items = turnItems(deps.sessions.chat(sessionId).items, turn.upTo);
    const scope = deps.scopes.get(record.scopeId);
    const root = scope?.openspec?.root;
    let digest = '';
    if (scope && root) {
      try {
        const schema = readSchema(root);
        const detail = await runner.detail(scope, root, schema, tag.change);
        const checks = await runner.checks(scope, root, schema, tag.change);
        const changeLogged = await changeLog(scope, root, tag.change).catch(() => null);
        digest = changeDigest({ detail, checks: checks.checks, code: checks.code, self: target.id, log: changeLogged });
      } catch {
        // The change was archived or removed meanwhile: the report still goes out.
      }
    }
    const text = childReport({ child: turn.summary, change: tag.change, reason, error, last: lastAssistantText(items), digest });
    await deps.sessions.message(target.id, text, [], { from: 'app' });
  };

  /** Who asked for each running turn, read when it started (the user message is in the transcript by then). */
  const askedBy = new Map<string, boolean>();

  // A tagged session that starts, stops or asks something changes its change's
  // activity and buttons: tell the tab, once per burst.
  const seen = new Map<string, string>();
  const pending = new Map<string, { scopeId: string; change: string }>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    for (const { scopeId, change } of pending.values()) publish(scopeId, change);
    pending.clear();
  };
  const unsubscribe = deps.hub.subscribe((event) => {
    if (event.type === 'run.start') {
      turns.started(event.sessionId, event.runId);
      if (deps.sessions.record(event.sessionId)?.openspec) {
        askedBy.set(event.sessionId, lastAskedByOrchestrator(deps.sessions.chat(event.sessionId).items));
      }
      return;
    }
    if (event.type === 'run.end') {
      const { sessionId, reason } = event;
      const error = event.error ?? null;
      // Captured now: the next queued message starts a new turn right after this event.
      const record = deps.sessions.record(sessionId);
      const turn: TurnEnd | null = record?.openspec
        ? { askedByOrchestrator: askedBy.get(sessionId) ?? false, summary: deps.sessions.summary(record), upTo: deps.sessions.chat(sessionId).items.length }
        : null;
      askedBy.delete(sessionId);
      const late = setTimeout(() => {
        void runner.checkFinished(sessionId, reason === 'done')
          .then((result) => { if (result) publish(result.scopeId, result.change); })
          .catch((failure: unknown) => console.error(`[openspec] next check did not start: ${failure instanceof Error ? failure.message : String(failure)}`));
        if (turn) {
          void report(sessionId, reason, error, turn)
            .catch((failure: unknown) => console.error(`[openspec] could not report to the orchestrator: ${failure instanceof Error ? failure.message : String(failure)}`));
        }
      }, REPORT_DELAY_MS);
      late.unref?.();
      return;
    }
    if (event.type !== 'session.updated') return;
    const tag = event.session.openspec;
    if (event.session.archivedAt) turns.forget(event.session.id);
    if (!tag) return;
    const key = `${event.session.state}|${event.session.archivedAt ?? ''}|${event.session.hasQuestions ? 1 : 0}`;
    if (seen.get(event.session.id) === key) return;
    seen.set(event.session.id, key);
    pending.set(`${event.session.scopeId}\n${tag.change}`, { scopeId: event.session.scopeId, change: tag.change });
    if (!timer) {
      timer = setTimeout(flush, SESSION_EVENT_DEBOUNCE_MS);
      timer.unref?.();
    }
  });

  registerRoutes(server, {
    scopes: deps.scopes,
    detector,
    cli,
    runner,
    state,
    settings: deps.settings,
    onWrite: (scopeId) => detector.invalidate(scopeId),
    notify: publish,
    versions,
    changeLog,
  });

  const dispose = () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
    dropContributor();
    dropTools();
    detector.dispose();
  };
  process.once('exit', dispose);
  return { dispose, runner, state, log };
}
