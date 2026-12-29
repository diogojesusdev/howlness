import path from 'node:path';
import type { ChangeRepos, DeployRun, DeployWorkflow, OpenSpecPrs, PrepareReposResult, Scope } from '@howlness/protocol';
import { HttpError, jsonBody, type ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import { changeDetail, findChange, readArtifact } from './changes.js';
import type { OpenSpecDetector } from './detect.js';
import type { TargetRepos } from './repos.js';
import { changeRef } from './runner.js';
import { readSchema } from './schema.js';
import { openTarget } from '../../open-target.js';
import { readTextFile } from '../../files.js';
import { findInCodeRoots, type CodeRoot } from './code-files.js';
import { readProposalRepoCandidates, readRepoCandidates } from './repo-candidates.js';
import { localDispatchableWorkflows } from './workflows.js';

const BASE = '/api/scopes/:id/openspec';
/** gh is asked once per change for the list: keep a big store from fanning out forever. */
const MAX_LISTED_PRS = 30;

/**
 * The target-repo routes (Phase 4.1/4.2): each change's picked repos with their
 * branch state and pull requests, Prepare (create the missing worktrees), and the
 * pull request of each active change for the change list.
 */
export function registerRepoRoutes(server: ApiServer, deps: {
  scopes: ScopeStore;
  detector: OpenSpecDetector;
  repos: TargetRepos;
  notify: (scopeId: string, change: string | null) => void;
  /** The repo's dispatchable workflows on a branch, one dispatch, and one run's status (`GitHubHosts.workflows/deployWorkflow/deployRun`). */
  workflows?: (host: string, repo: string, ref: string) => Promise<DeployWorkflow[]>;
  deployWorkflow?: (host: string, repo: string, workflow: string, ref: string, inputs: Record<string, string>) => Promise<{ runId: number | null; url: string | null }>;
  deployRun?: (host: string, repo: string, runId: number) => Promise<DeployRun>;
}): void {
  /** The scope and the OpenSpec root; with a change, the root that holds that change (its own checkout, homes.ts). */
  const rootOf = (id: string, change?: unknown): { scope: Scope; root: string } => {
    const scope = deps.scopes.get(id);
    if (!scope) throw new HttpError(404, 'scope not found');
    const root = change === undefined ? scope.openspec?.root ?? deps.detector.rootOf(scope) : deps.detector.changeRoot(scope, change);
    if (!root) throw new HttpError(404, 'This folder is not an OpenSpec root (no openspec/ folder).');
    return { scope, root };
  };

  /** A plain OpenSpec root is its own code repo: it has no list to set up. */
  const requireStore = (scope: Scope) => {
    if (!scope.openspec?.storeId) throw new HttpError(409, 'This folder is its own code repo (it is not an OpenSpec store): there is nothing to set up.');
  };

  /** gh's own line for a refusal, with no token in it. */
  const ghLine = (error: unknown): string => (error instanceof Error ? error.message.split('\n').map((line) => line.trim()).find(Boolean) ?? 'gh failed' : String(error));

  /** The GitHub repo behind a change's repo row (`name`), or a 409 when it has none, and its local checkout when one exists. */
  const deployTargetOf = async (scope: Scope, root: string, files: Awaited<ReturnType<typeof changeDetail>>, name: string | null): Promise<{ host: string; repo: string; branch: string; dir: string | null }> => {
    const resolved = await deps.repos.resolve(scope, root, changeRef(root, files), { prs: false });
    const row = resolved.repos.find((item) => (item.name === name || item.repo === name) && item.host && item.repo);
    if (!row?.host || !row.repo) throw new HttpError(409, 'This repo has no GitHub remote: a manual deploy needs a GitHub Actions workflow in it.');
    return { host: row.host, repo: row.repo, branch: resolved.branch, dir: row.dir ?? row.worktree ?? null };
  };

  server
    .get(`${BASE}/repo-candidates`, ({ params }) => {
      const { scope, root } = rootOf(params.id!);
      requireStore(scope);
      return readRepoCandidates(root);
    })
    // ---------- a change's repos ----------
    .get(`${BASE}/changes/:change/repo-candidates`, async ({ params }) => {
      const { scope, root } = rootOf(params.id!, params.change);
      requireStore(scope);
      const change = findChange(root, params.change);
      if (!change) throw new HttpError(404, 'Change not found.');
      const proposal = await readArtifact(root, `${change.rel}/proposal.md`).catch((error: unknown) => {
        if (error instanceof Error && 'status' in error && error.status === 404) return null;
        throw error;
      });
      return readProposalRepoCandidates(root, proposal?.text ?? null);
    })
    .get(`${BASE}/changes/:change/repos`, async ({ params }): Promise<ChangeRepos> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      return deps.repos.resolve(scope, root, changeRef(root, files));
    })
    .put(`${BASE}/changes/:change/repos`, async ({ params, body }): Promise<ChangeRepos> => {
      const { scope, root } = rootOf(params.id!, params.change);
      requireStore(scope);
      const files = await changeDetail(root, readSchema(root), params.change);
      if (files.archived) throw new HttpError(409, 'The change is archived.');
      const input = jsonBody<{ repos?: unknown }>(body);
      const result = await deps.repos.updateChange(scope, root, changeRef(root, files), input.repos ?? []);
      deps.notify(scope.id, files.name);
      return result;
    })
    // The repo's deploy mode ('push' or 'manual'), remembered per workspace for the target: every change that touches
    // the repo reads the same answer. A repo with no mode stored has not been chosen yet.
    .put(`${BASE}/changes/:change/repos/deploy-mode`, async ({ params, body }): Promise<ChangeRepos> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      if (files.archived) throw new HttpError(409, 'The change is archived.');
      const input = jsonBody<{ target?: unknown; deployMode?: unknown }>(body);
      const result = await deps.repos.setDeployMode(scope, root, changeRef(root, files), input.target, input.deployMode);
      deps.notify(scope.id, files.name);
      return result;
    })
    // Remembers (or clears) the manual-deploy workflow and the inputs last given for one repo of a change.
    .put(`${BASE}/changes/:change/repos/deploy-workflow`, async ({ params, body }): Promise<ChangeRepos> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      if (files.archived) throw new HttpError(409, 'The change is archived.');
      const input = jsonBody<{ name?: unknown; workflow?: unknown; inputs?: unknown }>(body);
      const result = await deps.repos.setDeployWorkflow(scope, root, changeRef(root, files), input.name, input.workflow ?? null, input.inputs);
      deps.notify(scope.id, files.name);
      return result;
    })
    .put(`${BASE}/changes/:change/repos/deployed`, async ({ params, body }): Promise<ChangeRepos> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      if (files.archived) throw new HttpError(409, 'The change is archived.');
      const input = jsonBody<{ target?: unknown; deployed?: unknown }>(body);
      const result = await deps.repos.setManualDeploy(scope, root, changeRef(root, files), input.target, input.deployed);
      deps.notify(scope.id, files.name);
      return result;
    })
    // The manual deploy workflow of a repo of this change: the workflows that can be dispatched by hand on the change's
    // branch (with their inputs as that branch has them), the dispatch itself (on the same branch), and one run's status
    // for the popover to follow. The change's checkout is on that same branch, so its `.github/workflows` files answer
    // straight away; GitHub is asked only when there is no checkout with workflows to read.
    .get(`${BASE}/changes/:change/repos/workflows`, async ({ params, url }): Promise<{ workflows: DeployWorkflow[]; reason: string | null }> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      const target = await deployTargetOf(scope, root, files, url.searchParams.get('name'));
      const local = localDispatchableWorkflows(target.dir);
      if (local !== null) return { workflows: local, reason: null };
      if (!deps.workflows) return { workflows: [], reason: 'GitHub is not available in this engine.' };
      try {
        return { workflows: await deps.workflows(target.host, target.repo, target.branch), reason: null };
      } catch (error) {
        throw new HttpError(502, ghLine(error));
      }
    })
    .post(`${BASE}/changes/:change/repos/deploy-run`, async ({ params, body }): Promise<{ runId: number | null; url: string | null; ref: string }> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      if (files.archived) throw new HttpError(409, 'The change is archived.');
      const input = jsonBody<{ name?: unknown; workflow?: unknown; inputs?: unknown }>(body);
      const target = await deployTargetOf(scope, root, files, typeof input.name === 'string' ? input.name : null);
      if (typeof input.workflow !== 'string' || !input.workflow) throw new HttpError(400, 'workflow is required');
      if (!deps.deployWorkflow) throw new HttpError(503, 'GitHub is not available in this engine.');
      const values: Record<string, string> = {};
      if (input.inputs && typeof input.inputs === 'object' && !Array.isArray(input.inputs)) {
        for (const [key, value] of Object.entries(input.inputs as Record<string, unknown>)) if (value !== undefined && value !== null) values[key] = String(value);
      }
      const ref = target.branch;
      try {
        const started = await deps.deployWorkflow(target.host, target.repo, input.workflow, ref, values);
        deps.notify(scope.id, files.name);
        return { ...started, ref };
      } catch (error) {
        throw new HttpError(502, ghLine(error));
      }
    })
    .get(`${BASE}/changes/:change/repos/deploy-run/:runId`, async ({ params, url }): Promise<DeployRun> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      const target = await deployTargetOf(scope, root, files, url.searchParams.get('name'));
      const runId = Number(params.runId);
      if (!Number.isSafeInteger(runId) || runId <= 0) throw new HttpError(400, 'runId must be a positive number');
      if (!deps.deployRun) throw new HttpError(503, 'GitHub is not available in this engine.');
      try {
        return await deps.deployRun(target.host, target.repo, runId);
      } catch (error) {
        throw new HttpError(502, ghLine(error));
      }
    })
    .post(`${BASE}/changes/:change/repos/prepare`, async ({ params, body }): Promise<PrepareReposResult> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      if (files.archived) throw new HttpError(409, 'The change is archived.');
      const input = jsonBody<{ name?: unknown }>(body ?? {});
      if (input.name !== undefined && (typeof input.name !== 'string' || !input.name.trim())) throw new HttpError(400, 'name must be a non-empty string');
      const result = await deps.repos.prepare(scope, root, changeRef(root, files), typeof input.name === 'string' ? input.name : undefined);
      deps.notify(scope.id, files.name);
      return result;
    })
    // The legacy tool's VS Code and folder buttons of a code repo: open the folder the change works in. Only a `dir` the resolver
    // returned for this change can be opened, never a path from the request.
    .post(`${BASE}/changes/:change/repos/open`, async ({ params, body }) => {
      const { scope, root } = rootOf(params.id!, params.change);
      const input = jsonBody<{ name?: string; scopeId?: string; target?: 'folder' | 'vscode' }>(body);
      const files = await changeDetail(root, readSchema(root), params.change);
      const resolved = await deps.repos.resolve(scope, root, changeRef(root, files));
      // The scope id is unique; a name is the fallback for callers that only kept the label.
      const target = (input.scopeId ? resolved.repos.find((item) => item.scopeId === input.scopeId) : null)
        ?? resolved.repos.find((item) => item.name === input.name);
      if (!target) throw new HttpError(404, 'No such repo in this change.');
      const dir = target.self ? root : target.dir;
      if (!dir) throw new HttpError(409, `${target.name} has no checkout for this change yet: Prepare creates it.`);
      try { await openTarget(dir, input.target === 'vscode' ? 'vscode' : 'folder'); } catch (error) { throw new HttpError(500, error instanceof Error ? error.message : String(error)); }
      return { ok: true };
    })
    .get(`${BASE}/code-file`, async ({ params, url }) => {
      const wanted = url.searchParams.get('path') ?? '';
      const change = url.searchParams.get('change');
      const { scope, root } = rootOf(params.id!, change ?? undefined);
      const roots: CodeRoot[] = [];
      if (change) {
        const files = await changeDetail(root, readSchema(root), change).catch(() => null);
        if (files) {
          const resolved = await deps.repos.resolve(scope, root, changeRef(root, files), { prs: false });
          for (const repo of resolved.repos) if (!repo.self && repo.dir) roots.push({ name: repo.name, scopeId: repo.scopeId, dir: repo.dir });
        }
      }
      for (const repo of deps.repos.pickedRoots(scope)) {
        if (!roots.some((item) => item.dir === repo.dir)) roots.push(repo);
      }
      const hit = findInCodeRoots(roots, wanted);
      if (!hit) throw new HttpError(404, `${wanted} was not found in the code repos of this workspace.`);
      return { ...readTextFile(hit.root, hit.relative), root: hit.root, path: hit.relative, repo: hit.name, scopeId: hit.scopeId };
    })
    .get(`${BASE}/prs`, async ({ params }): Promise<OpenSpecPrs> => {
      const { scope, root } = rootOf(params.id!);
      const remote = await deps.repos.storeRemote(scope, root);
      const result: OpenSpecPrs = { host: remote.host, repo: remote.repo, changes: {} };
      if (!remote.repo) return result;
      const { changes } = await deps.detector.listChanges(scope, root, readSchema(root));
      await Promise.all(changes.slice(0, MAX_LISTED_PRS).map(async (change) => {
        const ref = { name: change.name, dir: path.join(change.folder ?? root, ...change.path.split('/')) };
        const { branch } = deps.repos.branchOf(ref);
        result.changes[change.id] = { branch, pr: await deps.repos.prOf(remote, branch) };
      }));
      return result;
    });
}
