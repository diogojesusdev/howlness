import path from 'node:path';
import type { ChangeRepos, OpenSpecPrs, PrepareReposResult, Scope } from '@howlness/protocol';
import { HttpError, jsonBody, type ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import { changeDetail, listChanges } from './changes.js';
import type { OpenSpecDetector } from './detect.js';
import type { TargetRepos } from './repos.js';
import { changeRef } from './runner.js';
import { readSchema } from './schema.js';

const BASE = '/api/scopes/:id/openspec';
/** gh is asked once per change for the list: keep a big store from fanning out forever. */
const MAX_LISTED_PRS = 30;

/**
 * The target-repo routes (Phase 4.1/4.2): a change's repos with their branch
 * state and pull requests, Prepare (create the missing worktrees), and the
 * pull request of each active change for the change list.
 */
export function registerRepoRoutes(server: ApiServer, deps: {
  scopes: ScopeStore;
  detector: OpenSpecDetector;
  repos: TargetRepos;
  notify: (scopeId: string, change: string | null) => void;
}): void {
  const rootOf = (id: string): { scope: Scope; root: string } => {
    const scope = deps.scopes.get(id);
    if (!scope) throw new HttpError(404, 'scope not found');
    const root = scope.openspec?.root ?? deps.detector.rootOf(scope);
    if (!root) throw new HttpError(404, 'This folder is not an OpenSpec root (no openspec/ folder).');
    return { scope, root };
  };

  server
    .get(`${BASE}/changes/:change/repos`, async ({ params }): Promise<ChangeRepos> => {
      const { scope, root } = rootOf(params.id!);
      const files = await changeDetail(root, readSchema(root), params.change);
      return deps.repos.resolve(scope, root, changeRef(root, files));
    })
    .post(`${BASE}/changes/:change/repos/prepare`, async ({ params }): Promise<PrepareReposResult> => {
      const { scope, root } = rootOf(params.id!);
      const files = await changeDetail(root, readSchema(root), params.change);
      if (files.archived) throw new HttpError(409, 'The change is archived.');
      const result = await deps.repos.prepare(scope, root, changeRef(root, files));
      deps.notify(scope.id, files.name);
      return result;
    })
    // MAI's VS Code and folder buttons of a code repo: open the folder the change works in. Only a `dir` the resolver
    // returned for this change can be opened, never a path from the request.
    .post(`${BASE}/changes/:change/repos/open`, async ({ params, body }) => {
      const { scope, root } = rootOf(params.id!);
      const input = jsonBody<{ name?: string; target?: 'folder' | 'vscode' }>(body);
      const files = await changeDetail(root, readSchema(root), params.change);
      const resolved = await deps.repos.resolve(scope, root, changeRef(root, files));
      const target = resolved.repos.find((item) => item.name === input.name);
      if (!target) throw new HttpError(404, 'No such repo in this change.');
      const dir = target.self ? root : target.dir;
      if (!dir) throw new HttpError(409, `${target.name} has no checkout for this change yet: Prepare creates it.`);
      const { exec } = await import('../../exec.js');
      // `exec` never throws and never shows a shell: check what happened. On Windows `code` is code.cmd (needs cmd.exe)
      // and explorer.exe exits 1 even when it opened the folder.
      const win = process.platform === 'win32';
      const result = input.target === 'vscode'
        ? (win
          ? await exec('cmd.exe', ['/d', '/s', '/c', `"code "${dir}""`], { timeoutMs: 15_000, windowsVerbatimArguments: true })
          : await exec('code', [dir], { timeoutMs: 15_000 }))
        : await exec(win ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', [dir], { timeoutMs: 15_000 });
      const opened = result.code === 0 || (win && input.target !== 'vscode' && result.code === 1 && !result.stderr.trim());
      if (!opened) throw new HttpError(500, `Could not open ${dir}${input.target === 'vscode' ? ' in VS Code (is the "code" command on PATH?)' : ''}: ${result.stderr.trim() || `exit ${result.code}`}`);
      return { ok: true };
    })
    .get(`${BASE}/prs`, async ({ params }): Promise<OpenSpecPrs> => {
      const { scope, root } = rootOf(params.id!);
      const remote = await deps.repos.storeRemote(scope, root);
      const result: OpenSpecPrs = { host: remote.host, repo: remote.repo, changes: {} };
      if (!remote.repo) return result;
      const { changes } = await listChanges(root, readSchema(root));
      await Promise.all(changes.slice(0, MAX_LISTED_PRS).map(async (change) => {
        const ref = { name: change.name, dir: path.join(root, ...change.path.split('/')), capabilities: [] };
        const { branch } = deps.repos.branchOf(ref);
        result.changes[change.id] = { branch, pr: await deps.repos.prOf(remote, branch) };
      }));
      return result;
    });
}
