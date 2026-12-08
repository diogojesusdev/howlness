import type { ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import type { SettingsStore } from '../../config.js';
import type { EventHub } from '../../ws.js';
import { OpenSpecCli } from './cli.js';
import { OpenSpecDetector } from './detect.js';
import { registerRoutes } from './routes.js';

/**
 * The OpenSpec feature. Core code never imports anything from this folder
 * except this one call from main.ts; it reaches the core only through
 * generic hooks (`ScopeStore.use`, the router, the event hub).
 */
export function registerOpenSpec(server: ApiServer, deps: { scopes: ScopeStore; hub: EventHub; settings: SettingsStore }): { dispose: () => void } {
  const cli = new OpenSpecCli({ configured: () => deps.settings.get().openspec?.cliPath ?? null });
  const publish = (scopeId: string, change: string | null) => {
    const scope = deps.scopes.get(scopeId);
    deps.hub.publish({ type: 'openspec.changed', sessionId: '', scopeId, change, openspec: scope?.openspec ?? null });
  };
  const detector = new OpenSpecDetector({ onChange: publish, cli: () => cli.cached });

  deps.scopes.use({
    decorate: (scope) => {
      const info = detector.info(scope);
      if (!info) return scope;
      // The CLI is probed once, in the background, the first time a root is seen.
      if (!cli.cached) void cli.info();
      return { ...scope, openspec: info };
    },
    removed: (id) => detector.remove(id),
  });

  registerRoutes(server, {
    scopes: deps.scopes,
    detector,
    cli,
    onWrite: (scopeId) => detector.invalidate(scopeId),
  });

  const dispose = () => detector.dispose();
  process.once('exit', dispose);
  return { dispose };
}
