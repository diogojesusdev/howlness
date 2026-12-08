import type { ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import type { SettingsStore } from '../../config.js';
import type { SessionHost } from '../../sessions.js';
import type { EventHub } from '../../ws.js';
import { OpenSpecCli } from './cli.js';
import { OpenSpecDetector } from './detect.js';
import { openspecGuidance, openspecStoreNote } from './prompt.js';
import { registerRoutes } from './routes.js';
import { StageRunner } from './runner.js';
import { OpenSpecState } from './state.js';

const SESSION_EVENT_DEBOUNCE_MS = 250;

/**
 * The OpenSpec feature. Core code never imports anything from this folder
 * except this one call from main.ts; it reaches the core only through
 * generic hooks (`ScopeStore.use`, the router, the event hub's `subscribe`,
 * `SessionHost.addPromptContributor` and the session's optional `openspec` tag).
 */
export function registerOpenSpec(
  server: ApiServer,
  deps: {
    scopes: ScopeStore;
    hub: EventHub;
    settings: SettingsStore;
    sessions: Pick<SessionHost, 'create' | 'summaries' | 'addPromptContributor'>;
  },
): { dispose: () => void; runner: StageRunner; state: OpenSpecState } {
  const cli = new OpenSpecCli({ configured: () => deps.settings.get().openspec?.cliPath ?? null });
  const publish = (scopeId: string, change: string | null) => {
    const scope = deps.scopes.get(scopeId);
    deps.hub.publish({ type: 'openspec.changed', sessionId: '', scopeId, change, openspec: scope?.openspec ?? null });
  };
  const detector = new OpenSpecDetector({ onChange: publish, cli: () => cli.cached });
  const state = new OpenSpecState();
  const runner = new StageRunner({ sessions: deps.sessions, state, settings: deps.settings });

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
    },
  });

  // Tagged sessions hear about their change; other sessions in a root get one line.
  const dropContributor = deps.sessions.addPromptContributor(({ record, scope }) => {
    const info = scope?.openspec;
    if (!info) return null;
    return record.openspec ? openspecGuidance(info, record.openspec) : openspecStoreNote(info);
  });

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
    if (event.type !== 'session.updated') return;
    const tag = event.session.openspec;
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
  });

  const dispose = () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
    dropContributor();
    detector.dispose();
  };
  process.once('exit', dispose);
  return { dispose, runner, state };
}
