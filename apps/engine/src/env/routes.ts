import fs from 'node:fs/promises';
import type { LocalEnvStatus, RunState, Scope, WorkspaceEnvLog, WorkspaceEnvRunbook } from '@howlness/protocol';
import { HttpError, jsonBody, type ApiServer } from '../server.js';
import type { ScopeStore } from '../scopes.js';
import type { RunManager, RunStartInput } from '../runs.js';
import type { LocalEnvs } from './localenv.js';
import { readWorkspaceRunbook, saveWorkspaceRunbook, workspaceStatus } from './workspace.js';

const LOG_TAIL = 16 * 1024;

/**
 * The workspace environment routes: the same shape as a change's env routes
 * (`features/openspec/env-routes.ts`), without a change. The Run button of the
 * header keeps its own `/run` routes; the run dialog reads the environment,
 * edits the runbook and follows one service's log here.
 */
export function registerWorkspaceEnvRoutes(server: ApiServer, deps: {
  scopes: ScopeStore;
  envs: LocalEnvs;
  runs: RunManager;
}): void {
  const scopeOf = (raw: string | undefined): Scope => {
    const scope = raw ? deps.scopes.get(raw) : null;
    if (!scope) throw new HttpError(404, 'scope not found');
    if (scope.internal) throw new HttpError(409, 'The app\'s own folder has no environment.');
    return scope;
  };

  const status = (scope: Scope): Promise<LocalEnvStatus> => workspaceStatus(deps.envs, scope);

  server
    .get('/api/scopes/:id/env', async ({ params }): Promise<LocalEnvStatus> => status(scopeOf(params.id)))
    .get('/api/scopes/:id/env/runbook', async ({ params }): Promise<WorkspaceEnvRunbook> => readWorkspaceRunbook(scopeOf(params.id)))
    // The user's edit of the runbook; `etag` is the version the editor started from (409 when the agent wrote it again).
    .put('/api/scopes/:id/env/runbook', async ({ params, body }): Promise<{ etag: string }> => {
      const scope = scopeOf(params.id);
      const input = jsonBody<{ text?: unknown; etag?: unknown; force?: unknown }>(body);
      // A first run has no env.json yet: this is the runbook the agent reads back, so it is created here.
      return saveWorkspaceRunbook(scope, input);
    })
    .get('/api/scopes/:id/env/log', async ({ params, url }): Promise<WorkspaceEnvLog> => {
      const current = await status(scopeOf(params.id));
      const name = url.searchParams.get('service') ?? '';
      const service = current.services.find((item) => item.name.toLowerCase() === name.toLowerCase());
      if (!service?.log) throw new HttpError(404, 'That service has no log yet.');
      const handle = await fs.open(service.log, 'r');
      try {
        const { size } = await handle.stat();
        const length = Math.min(size, LOG_TAIL);
        const buffer = Buffer.alloc(length);
        await handle.read(buffer, 0, length, size - length);
        return { text: buffer.toString('utf8'), path: service.log };
      } finally {
        await handle.close();
      }
    })
    .post('/api/scopes/:id/run', async ({ params, body }): Promise<RunState> => {
      const scope = scopeOf(params.id);
      const input = body ? jsonBody<RunStartInput>(body) : {};
      return deps.runs.start(scope, input);
    })
    .post('/api/scopes/:id/run/stop', async ({ params }): Promise<RunState> => deps.runs.stop(scopeOf(params.id)))
    .post('/api/scopes/:id/run/rediscover', async ({ params, body }): Promise<RunState> => {
      const scope = scopeOf(params.id);
      const input = body ? jsonBody<RunStartInput>(body) : {};
      return deps.runs.rediscover(scope, input);
    });
}
