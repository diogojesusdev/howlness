import { isBackendId, scopeStageSettingsFor, setGlobalStageSettings, stageSettingsFor, type BackendId, type ChangeLog, type ChangeSummary, type ChecksReport, type ChecksRunResult, type OpenSpecCliInfo, type OpenSpecConfigPayload, type OpenSpecGlobalStageSettings, type OpenSpecOverview, type OpenSpecSettingsPayload, type OpenSpecUpdateCheck, type OpenSpecUpdateResult, type OpenSpecVersions, type QuickArchiveResult, type Scope, type StageStartInput, type TaskRefInfo } from '@howlness/protocol';
import path from 'node:path';
import { HttpError, jsonBody, type ApiServer } from '../../server.js';
import { headBranchSync } from '../../git.js';
import type { ScopeStore } from '../../scopes.js';
import type { SettingsStore } from '../../config.js';
import { listSkills } from '../../skills.js';
import { findChange, listSpecs, readDelta, readSpec, tickTask, writeArtifact } from './changes.js';
import { quickArchive } from './archive.js';
import type { OpenSpecCli } from './cli.js';
import type { OpenSpecDetector } from './detect.js';
import { findTask } from './parse.js';
import type { StageRunner } from './runner.js';
import { readSchema } from './schema.js';
import { sanitizeStageChoice, sanitizeStageSettings, STAGE_VARIABLES, stageInfos, stageSkillCandidates } from './stages.js';
import { sanitizeShipped } from './shipped.js';
import type { OpenSpecState } from './state.js';
import type { TargetRepos } from './repos.js';
import type { OpenSpecVersionService } from './versions.js';

export interface RouteDeps {
  scopes: ScopeStore;
  detector: OpenSpecDetector;
  cli: OpenSpecCli;
  runner: StageRunner;
  state: OpenSpecState;
  /** The store's repo setup: the per-change picks of changes that are gone are dropped here. */
  repos: TargetRepos;
  settings: SettingsStore;
  /** A file under openspec/ was written through the API. */
  onWrite: (scopeId: string, change: string | null) => void;
  /** Something the tab shows changed without a file write (a review override). */
  notify: (scopeId: string, change: string | null) => void;
  /** The questions, decisions and corrections of a change (log.ts). */
  changeLog: (scope: Scope, root: string, change: unknown) => Promise<ChangeLog>;
  versions: OpenSpecVersionService;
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

const objectBody = (body: unknown): Record<string, unknown> => (body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {});

/** The fields of a stage start/preview request, typed; anything else is dropped. */
function stageInput(body: unknown): StageStartInput {
  const raw = objectBody(body);
  const text = (key: string) => (typeof raw[key] === 'string' ? raw[key] as string : undefined);
  return {
    notes: text('notes'),
    prompt: text('prompt'),
    sessionId: text('sessionId'),
    presetId: text('presetId') ?? null,
    model: text('model') ?? null,
    thinking: text('thinking') ?? null,
    contextTier: raw.contextTier === 'default' || raw.contextTier === 'long_context' ? raw.contextTier : undefined,
    contextLimit: raw.contextLimit === null || typeof raw.contextLimit === 'number' ? raw.contextLimit as number | null : undefined,
    skill: typeof raw.skill === 'string' ? raw.skill : undefined,
    followUp: raw.followUp === false ? false : undefined,
  };
}

/** The `/api/scopes/:id/openspec/*` routes. Every route 404s when the scope is not an OpenSpec root. */
export function registerRoutes(server: ApiServer, deps: RouteDeps): void {
  /** The scope and the OpenSpec root; with a change, the root that holds that change (its own checkout, homes.ts). */
  const rootOf = (id: string, change?: unknown): { scope: Scope; root: string } => {
    const scope = deps.scopes.get(id);
    if (!scope) throw new HttpError(404, 'scope not found');
    const root = change === undefined ? scope.openspec?.root ?? deps.detector.rootOf(scope) : deps.detector.changeRoot(scope, change);
    if (!root) throw new HttpError(404, 'This folder is not an OpenSpec root (no openspec/ folder).');
    return { scope, root };
  };

  const backendOf = (value: unknown, fallback: BackendId): BackendId => (isBackendId(value) ? value : fallback);
  const currentBackend = (): BackendId => deps.settings.get().backend ?? 'openrouter';

  const settingsPayload = (scope: Scope, backend: BackendId = currentBackend()): OpenSpecSettingsPayload => {
    const settings = deps.settings.get();
    const scopeSettings = deps.state.get(scope.id);
    return {
      scope: scopeSettings,
      backend,
      stageSettings: sanitizeStageSettings(stageSettingsFor(settings, backend)),
      scopeStageSettings: sanitizeStageSettings(scopeStageSettingsFor(scopeSettings, backend)),
      stages: stageInfos(deps.state.stages(scope.id)),
    };
  };

  /** The global per-stage model, effort and context of one backend, with the stages it can be set for. */
  const globalStageSettings = (backend: BackendId = currentBackend()): OpenSpecGlobalStageSettings => ({
    stages: stageInfos(deps.state.globalStages()),
    stageSettings: sanitizeStageSettings(stageSettingsFor(deps.settings.get(), backend)),
    backend,
  });

  /** Every skill that can run a stage in an OpenSpec workspace, for the app-wide stage editor. */
  const skillOptions = (): string[] => {
    const names = new Set<string>();
    for (const scope of deps.scopes.list()) {
      if (!scope.openspec) continue;
      for (const skill of stageSkillCandidates(listSkills(scope.path))) names.add(skill.name);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  };

  /** Settings → OpenSpec: the app-wide stage configuration, validation's workspace list and template variables. */
  const configPayload = (): OpenSpecConfigPayload => ({
    templates: deps.state.templates(),
    skills: deps.state.skills(),
    customStages: deps.state.library(),
    shippedStages: sanitizeShipped(deps.settings.get().openspec?.shippedStages),
    stages: stageInfos(deps.state.stages()),
    variables: STAGE_VARIABLES,
    shipped: deps.state.shipped(),
    skillOptions: skillOptions(),
  });

  const notifyConfig = () => {
    for (const scope of deps.scopes.list()) if (scope.openspec) deps.notify(scope.id, null);
  };

  server
    .get(BASE, async ({ params }): Promise<OpenSpecOverview> => {
      const { scope, root } = rootOf(params.id!);
      const schema = readSchema(root);
      const [lists, specs, cli] = await Promise.all([deps.detector.listChanges(scope, root, schema), listSpecs(root), cliInfo(deps.cli)]);
      const info = deps.detector.info(scope)!;
      await deps.runner.reconcileChangeMasters(scope, root, new Set(lists.changes.map((change) => change.name)), new Set(lists.archived.map((change) => change.name)));
      deps.repos.prune(scope, new Set([...lists.changes.map((change) => change.name), ...lists.archived.map((change) => change.name)]));
      // Each change's spend, for the rail and the header: a change of no spend carries none.
      const withCost = (change: ChangeSummary): ChangeSummary => {
        const cost = deps.runner.costOf(scope.id, change.name);
        if (!(cost.total > 0) && !((cost.credits ?? 0) > 0)) return change;
        return { ...change, spent: { usd: cost.total, ...(cost.credits ? { credits: cost.credits } : {}) } };
      };
      return { info: { ...info, activeChanges: lists.changes.length, cli }, schema, changes: lists.changes.map(withCost), archived: lists.archived.map(withCost), specs, branch: headBranchSync(root, { fresh: true }) ?? null };
    })
    .get(`${BASE}/changes/:change`, async ({ params }) => {
      const { scope, root } = rootOf(params.id!, params.change);
      return deps.runner.detail(scope, root, readSchema(root), params.change);
    })
    .get(`${BASE}/changes/:change/tasks/:task`, async ({ params }): Promise<TaskRefInfo> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const detail = await deps.runner.detail(scope, root, readSchema(root), params.change);
      const list = detail.taskList;
      const item = list ? findTask(list.items, params.task!) : null;
      if (!list || !item) throw new HttpError(404, `${detail.name} has no task ${params.task}.`);
      const relative = path.relative(scope.path, path.join(rootOf(params.id!).root, ...list.path.split('/'))).replace(/\\/g, '/');
      const inside = relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
      return { change: detail.name, id: params.task!, text: item.text, done: item.done, section: item.section, line: item.line, path: list.path, filePath: inside ? relative : null };
    })
    .get(`${BASE}/changes/:change/delta`, async ({ params, url }) => {
      const { root } = rootOf(params.id!, params.change);
      return readDelta(root, params.change, url.searchParams.get('path'));
    })
    .get(`${BASE}/specs/:capability`, async ({ params }) => {
      const { root } = rootOf(params.id!);
      return readSpec(root, params.capability);
    })
    .put(`${BASE}/file`, async ({ params, body }) => {
      const { scope } = rootOf(params.id!);
      const input = jsonBody<{ path?: unknown; text?: unknown; etag?: unknown; force?: unknown }>(body);
      const saved = await writeArtifact(deps.detector.fileRoot(scope, String(input.path ?? '')), input.path, { text: input.text, etag: input.etag, force: input.force === true });
      const change = /^openspec\/changes\/(?:archive\/)?([^/]+)\//.exec(saved.path)?.[1] ?? null;
      deps.onWrite(params.id!, change === 'archive' ? null : change);
      return saved;
    })
    .post(`${BASE}/changes`, async ({ params, body }) => {
      const { scope, root } = rootOf(params.id!);
      const raw = objectBody(body);
      const created = await deps.runner.newChange(scope, root, readSchema(root), { ...stageInput(body), description: raw.description, id: raw.id });
      deps.onWrite(params.id!, created.change);
      return created;
    })
    .post(`${BASE}/changes/:change/stages/:stage/preview`, async ({ params, body }) => {
      const { scope, root } = rootOf(params.id!, params.change);
      return deps.runner.preview(scope, root, readSchema(root), params.change, params.stage!, stageInput(body));
    })
    .post(`${BASE}/changes/:change/stages/:stage`, async ({ params, body }) => {
      const { scope, root } = rootOf(params.id!, params.change);
      const session = await deps.runner.start(scope, root, readSchema(root), params.change, params.stage!, stageInput(body));
      return { session };
    })
    .post(`${BASE}/changes/:change/change-master`, async ({ params, body }) => {
      const { scope, root } = rootOf(params.id!, params.change);
      const opened = await deps.runner.changeMaster(scope, root, readSchema(root), params.change, { prompt: objectBody(body).prompt });
      if (opened.created) deps.notify(params.id!, opened.session.openspec?.change ?? null);
      return opened;
    })
    .get(`${BASE}/changes/:change/checks`, async ({ params }): Promise<ChecksReport> => {
      const { scope, root } = rootOf(params.id!, params.change);
      return deps.runner.checks(scope, root, readSchema(root), params.change);
    })
    .post(`${BASE}/changes/:change/checks`, async ({ params, body }): Promise<ChecksRunResult> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const raw = objectBody(body);
      const result = await deps.runner.runChecks(scope, root, readSchema(root), params.change, { names: raw.names });
      if (result.started.length) deps.notify(params.id!, result.started[0]!.openspec?.change ?? null);
      return result;
    })
    .post(`${BASE}/changes/:change/tasks/:line`, async ({ params, body }) => {
      const { root } = rootOf(params.id!, params.change);
      const raw = objectBody(body);
      const result = await tickTask(root, readSchema(root), params.change, params.line, { done: raw.done, etag: raw.etag });
      deps.onWrite(params.id!, params.change ?? null);
      return result;
    })
    .post(`${BASE}/changes/:change/review-override`, async ({ params, body }) => {
      const { scope, root } = rootOf(params.id!, params.change);
      const entry = findChange(root, params.change);
      if (!entry) throw new HttpError(404, `No change named ${params.change}`);
      const scopeSettings = deps.state.setReviewOverride(scope.id, entry.name, objectBody(body).on !== false);
      deps.notify(params.id!, entry.name);
      return scopeSettings;
    })
    .get(`${BASE}/settings`, ({ params, url }) => settingsPayload(rootOf(params.id!).scope, backendOf(url.searchParams.get('backend'), currentBackend())))
    .put(`${BASE}/settings`, ({ params, body }) => {
      const { scope } = rootOf(params.id!);
      const raw = objectBody(body);
      const backend = backendOf(raw.backend, currentBackend());
      deps.state.update(scope.id, { checkOrder: raw.checkOrder, stageSettings: raw.stageSettings, backend });
      return settingsPayload(scope, backend);
    })
    .get('/api/openspec/config', () => configPayload())
    .put('/api/openspec/config', ({ body }) => {
      const raw = objectBody(body);
      const map = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined);
      // Custom stages first: a template or skill in the same request may be for a stage it adds.
      if (raw.customStages !== undefined) deps.state.setCustomStages(raw.customStages);
      for (const [stage, value] of Object.entries(map(raw.templates) ?? {})) deps.state.setTemplate(stage, typeof value === 'string' ? value : null);
      for (const [stage, value] of Object.entries(map(raw.skills) ?? {})) deps.state.setSkill(stage, typeof value === 'string' ? value : null);
      const shipped = map(raw.shippedStages);
      if (shipped) for (const [name, enabled] of Object.entries(shipped)) deps.state.setShipped(name, enabled);
      notifyConfig();
      return configPayload();
    })
    .get('/api/openspec/stage-settings', ({ url }) => globalStageSettings(backendOf(url.searchParams.get('backend'), currentBackend())))
    // A patch for one backend: a stage's choice replaces its entry, null (or nothing chosen) removes it.
    .put('/api/openspec/stage-settings', ({ body }) => {
      const raw = objectBody(body);
      const backend = backendOf(raw.backend, currentBackend());
      const changes = objectBody(raw.stageSettings);
      const settings = deps.settings.get();
      const next = sanitizeStageSettings(stageSettingsFor(settings, backend));
      for (const [stage, value] of Object.entries(changes)) {
        const choice = sanitizeStageChoice(value);
        if (choice) next[stage] = choice;
        else delete next[stage];
      }
      deps.settings.save({ openspec: setGlobalStageSettings(settings, backend, next) });
      return globalStageSettings(backend);
    })
    .get(`${BASE}/changes/:change/log`, async ({ params }): Promise<ChangeLog> => {
      const { scope, root } = rootOf(params.id!, params.change);
      return deps.changeLog(scope, root, params.change);
    })
    .post(`${BASE}/changes/:change/archive`, async ({ params }): Promise<QuickArchiveResult> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const result = await quickArchive({ runner: deps.runner, cli: deps.cli }, scope, root, readSchema(root), params.change);
      if (result.ok) deps.onWrite(params.id!, null);
      deps.notify(params.id!, result.change);
      return result;
    })
    .get(`${BASE}/versions`, async ({ params }): Promise<OpenSpecVersions> => {
      const { root } = rootOf(params.id!);
      return deps.versions.versions(root);
    })
    .post(`${BASE}/versions/check`, async ({ params }): Promise<OpenSpecUpdateCheck> => {
      rootOf(params.id!);
      return deps.versions.check();
    })
    .post(`${BASE}/versions/update-store`, async ({ params, body }): Promise<OpenSpecUpdateResult> => {
      const { root } = rootOf(params.id!);
      const raw = objectBody(body);
      const result = await deps.versions.updateStore(root, raw.version, raw.confirm === true);
      deps.onWrite(params.id!, null);
      return result;
    })
    .post(`${BASE}/versions/update-cli`, async ({ params, body }): Promise<OpenSpecUpdateResult> => {
      const { root } = rootOf(params.id!);
      return deps.versions.updateCli(root, objectBody(body).confirm === true);
    })
    .post(`${BASE}/validate`, async ({ params, body }) => {
      const input = (body && typeof body === 'object' ? body : {}) as { change?: unknown };
      const asked = typeof input.change === 'string' && input.change.trim() ? input.change.trim() : null;
      const { root } = rootOf(params.id!, asked ?? undefined);
      if (asked === null) return deps.cli.validate(root, null);
      // Resolve the change as the workspace names it: an active change by id, an archived one by its plain name or its
      // dated folder id. The CLI validates it under its plain name, so the report names the change the user picked and
      // an unknown name is refused instead of being validated as an empty change.
      const entry = findChange(root, asked);
      if (!entry) throw new HttpError(404, `no change named "${asked}" in this workspace`);
      return deps.cli.validate(root, entry.name);
    })
    .post(`${BASE}/doctor`, async ({ params }) => {
      const { root } = rootOf(params.id!);
      return deps.cli.doctor(root);
    });
}
