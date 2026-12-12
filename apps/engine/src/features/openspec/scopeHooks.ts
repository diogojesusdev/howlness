import fs from 'node:fs';
import type { Scope } from '@howlness/protocol';
import type { ScopeHooks, ScopeStore } from '../../scopes.js';
import type { OpenSpecDetector } from './detect.js';

/**
 * How the OpenSpec feature hangs off the scope store: it adds `openspec` to every scope on its way out, and
 * detects again (and pushes the scope's OpenSpec state) the moment a repo's clone lands, because the miss
 * cached while the folder did not exist yet would otherwise last until some unrelated push.
 */
export function openspecScopeHooks(options: {
  detector: OpenSpecDetector;
  scopes: Pick<ScopeStore, 'get'>;
  /** Tells the UI the scope's OpenSpec facts (`openspec.changed`). */
  publish: (scopeId: string) => void;
  /** Called once when a root is first seen (the CLI is probed in the background). */
  onRoot?: () => void;
}): Pick<ScopeHooks, 'decorate' | 'cloneChanged'> {
  const { detector } = options;
  return {
    decorate: (scope: Scope) => {
      const info = detector.info(scope);
      if (!info) return scope;
      options.onRoot?.();
      return { ...scope, openspec: info };
    },
    cloneChanged: (id, clone) => {
      if (clone.state !== 'ready') return;
      detector.invalidate(id);
      // `get` decorates, which detects again and starts the watcher when the clone is an OpenSpec root.
      options.scopes.get(id);
      options.publish(id);
    },
  };
}

/** At engine start: detects every scope whose folder exists once, so the first page load finds the answer (and the watcher) ready. */
export function warmDetection(scopes: Pick<ScopeStore, 'list'>, detector: OpenSpecDetector): void {
  for (const scope of scopes.list()) {
    if (fs.existsSync(scope.path)) detector.info(scope);
  }
}
