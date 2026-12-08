import type { OpenSpecCliInfo, OpenSpecOverview, Scope } from '@howlness/protocol';
import { HttpError, jsonBody, type ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import { changeDetail, listChanges, listSpecs, readDelta, readSpec, writeArtifact } from './changes.js';
import type { OpenSpecCli } from './cli.js';
import type { OpenSpecDetector } from './detect.js';
import { readSchema } from './schema.js';

export interface RouteDeps {
  scopes: ScopeStore;
  detector: OpenSpecDetector;
  cli: OpenSpecCli;
  /** A file under openspec/ was written through the API. */
  onWrite: (scopeId: string, change: string | null) => void;
}

const BASE = '/api/scopes/:id/openspec';
const CLI_WAIT_MS = 4000;

/** The CLI probe result, waiting a little for the first probe but never blocking a page on a hung binary. */
async function cliInfo(cli: OpenSpecCli): Promise<OpenSpecCliInfo | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), CLI_WAIT_MS);
  });
  try {
    return (await Promise.race([cli.info(), timeout])) ?? cli.cached;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The `/api/scopes/:id/openspec/*` routes. Every route 404s when the scope is not an OpenSpec root. */
export function registerRoutes(server: ApiServer, deps: RouteDeps): void {
  const rootOf = (id: string): { scope: Scope; root: string } => {
    const scope = deps.scopes.get(id);
    if (!scope) throw new HttpError(404, 'scope not found');
    const root = scope.openspec?.root ?? deps.detector.rootOf(scope);
    if (!root) throw new HttpError(404, 'This folder is not an OpenSpec root (no openspec/ folder).');
    return { scope, root };
  };

  server
    .get(BASE, async ({ params }): Promise<OpenSpecOverview> => {
      const { scope, root } = rootOf(params.id!);
      const schema = readSchema(root);
      const [lists, specs, cli] = await Promise.all([listChanges(root, schema), listSpecs(root), cliInfo(deps.cli)]);
      const info = deps.detector.info(scope)!;
      return { info: { ...info, activeChanges: lists.changes.length, cli }, schema, ...lists, specs };
    })
    .get(`${BASE}/changes/:change`, async ({ params }) => {
      const { root } = rootOf(params.id!);
      return changeDetail(root, readSchema(root), params.change);
    })
    .get(`${BASE}/changes/:change/delta`, async ({ params, url }) => {
      const { root } = rootOf(params.id!);
      return readDelta(root, params.change, url.searchParams.get('path'));
    })
    .get(`${BASE}/specs/:capability`, async ({ params }) => {
      const { root } = rootOf(params.id!);
      return readSpec(root, params.capability);
    })
    .put(`${BASE}/file`, async ({ params, body }) => {
      const { root } = rootOf(params.id!);
      const input = jsonBody<{ path?: unknown; text?: unknown; etag?: unknown; force?: unknown }>(body);
      const saved = await writeArtifact(root, input.path, { text: input.text, etag: input.etag, force: input.force === true });
      const change = /^openspec\/changes\/(?:archive\/)?([^/]+)\//.exec(saved.path)?.[1] ?? null;
      deps.onWrite(params.id!, change === 'archive' ? null : change);
      return saved;
    })
    .post(`${BASE}/validate`, async ({ params, body }) => {
      const { root } = rootOf(params.id!);
      const input = (body && typeof body === 'object' ? body : {}) as { change?: unknown };
      const change = typeof input.change === 'string' && input.change.trim() ? input.change.trim() : null;
      return deps.cli.validate(root, change);
    })
    .post(`${BASE}/doctor`, async ({ params }) => {
      const { root } = rootOf(params.id!);
      return deps.cli.doctor(root);
    });
}
