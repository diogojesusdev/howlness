import fs from 'node:fs';
import path from 'node:path';
import { HttpError, jsonBody, type ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import { safeJoin, searchFiles } from '../../files.js';
import { changeDetail } from './changes.js';
import { findInCodeRoots, type CodeRoot } from './code-files.js';
import type { OpenSpecDetector } from './detect.js';
import type { TargetRepos } from './repos.js';
import { changeRef } from './runner.js';
import { readSchema } from './schema.js';

/** Most paths one check carries: a reply links a handful, and every extra path costs a lookup. */
export const MAX_FILE_REF_PATHS = 200;

/** The same test the UI makes (`internalLinks.isOutsideFilePath`): an explicit local path outside the folder. */
const OUTSIDE = /^(?:[A-Za-z]:[\\/]|[\\/]|\.{2}[\\/])|(?:^|[\\/])\.{2}(?:[\\/]|$)/;

const isFile = (file: string): boolean => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

export interface FileRefSources {
  /** The folder a file of the scope is read from (a change's own checkout for its files); default the scope's folder. */
  rootOf?: (file: string) => string;
  /** The workspace folder the link is resolved against (the scope, not a session worktree). */
  scopePath: string;
  /** The code repos a cited file may live in (the same roots the OpenSpec `code-file` route searches). */
  codeRoots: () => Promise<CodeRoot[]>;
  /** Whether the session linked the path from its own state folder (a Copilot session's `files/...`). */
  linkedExists?: (path: string) => boolean;
}

/** The one file of the workspace whose path ends with `requested`, as the hover card's `bySuffix` finds it. */
function uniqueSuffix(scopePath: string, requested: string): boolean {
  const tail = requested.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  if (!tail) return false;
  const hits = searchFiles(scopePath, path.posix.basename(tail)).filter((entry) => !entry.dir && entry.path.toLowerCase().endsWith(`/${tail}`));
  return hits.length === 1;
}

/**
 * Whether a file reference resolves to a file that exists, by the chain the hover card and the click use: an explicit
 * outside path (openable in VS Code whenever the file is there, whatever its preview says), then the scope folder,
 * then a file the session linked, then a unique suffix match, then the code repos of the change. The first hit wins,
 * and the code repos are only asked when nothing cheaper matched.
 */
export async function fileRefExists(requested: string, sources: FileRefSources): Promise<boolean> {
  const wanted = String(requested ?? '').trim();
  if (!wanted) return false;
  // An explicit absolute or `../` path points outside the workspace: it exists when the file does, sensitive name or not.
  if (OUTSIDE.test(wanted)) return isFile(path.resolve(sources.scopePath, wanted));
  try {
    if (isFile(safeJoin(sources.rootOf?.(wanted) ?? sources.scopePath, wanted))) return true;
  } catch {
    // outside the folder (a symlink leading out): try the rest of the chain
  }
  if (sources.linkedExists?.(wanted)) return true;
  if (uniqueSuffix(sources.scopePath, wanted)) return true;
  const roots = await sources.codeRoots();
  return roots.length > 0 && findInCodeRoots(roots, wanted) !== null;
}

/** The paths of `requested` that exist, deduplicated and capped at `MAX_FILE_REF_PATHS`. */
export async function resolveFileRefs(requested: string[], sources: FileRefSources): Promise<string[]> {
  const paths = [...new Set(requested.filter((item) => typeof item === 'string' && item.trim().length > 0))].slice(0, MAX_FILE_REF_PATHS);
  const existing: string[] = [];
  for (const item of paths) if (await fileRefExists(item, sources)) existing.push(item);
  return existing;
}

/** `POST /api/scopes/:id/file-refs`: which of the paths a reply cites exist, so only those become links. */
export function registerFileRefsRoute(server: ApiServer, deps: {
  scopes: ScopeStore;
  detector: OpenSpecDetector;
  repos: TargetRepos;
  hasLinkedFile: (sessionId: string, path: string) => boolean;
}): void {
  server.post('/api/scopes/:id/file-refs', async ({ params, body }) => {
    const scope = deps.scopes.get(params.id!);
    if (!scope) throw new HttpError(404, 'scope not found');
    const input = jsonBody<{ sessionId?: unknown; change?: unknown; paths?: unknown }>(body);
    const paths = Array.isArray(input.paths) ? input.paths.filter((item): item is string => typeof item === 'string') : [];
    const sessionId = typeof input.sessionId === 'string' && input.sessionId ? input.sessionId : null;
    const change = typeof input.change === 'string' && input.change ? input.change : null;
    let gathered: Promise<CodeRoot[]> | null = null;
    const gather = async (): Promise<CodeRoot[]> => {
      const root = change ? deps.detector.changeRoot(scope, change) : scope.openspec?.root ?? deps.detector.rootOf(scope);
      if (!root) return [];
      const out: CodeRoot[] = [];
      if (change) {
        const files = await changeDetail(root, readSchema(root), change).catch(() => null);
        if (files) {
          const resolved = await deps.repos.resolve(scope, root, changeRef(root, files), { prs: false }).catch(() => null);
          for (const repo of resolved?.repos ?? []) if (!repo.self && repo.dir) out.push({ name: repo.name, scopeId: repo.scopeId, dir: repo.dir });
        }
      }
      for (const repo of deps.repos.pickedRoots(scope)) if (!out.some((item) => item.dir === repo.dir)) out.push(repo);
      return out;
    };
    return {
      existing: await resolveFileRefs(paths, {
        scopePath: scope.path,
        rootOf: (file) => deps.detector.fileRoot(scope, file),
        codeRoots: () => (gathered ??= gather()),
        ...(sessionId ? { linkedExists: (path: string) => deps.hasLinkedFile(sessionId, path) } : {}),
      }),
    };
  });
}
