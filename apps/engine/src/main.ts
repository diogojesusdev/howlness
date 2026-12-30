import './runtime.js';
import { HEADLESS, HeadlessTurns } from './headless.js';
import { configureWebBridge } from './web-render.js';
import fs from 'node:fs';
import path from 'node:path';
import type { Scope } from '@howlness/protocol';
import type { AppState, BackendId, ApprovalDecision, ApprovalMode, AssetInstallRequest, AttachmentRef, AgentMemoryState, UserMemoryState, BulkInstallRequest, CopilotAppImportOutcome, CopilotAppImportRequest, CopilotAppImportResult, CopilotCliToggleRequest, CliToolSetting, CopilotImportRequest, HandoffRequest, BackendSwitchRequest, SessionBundle, SessionImportResult, McpBulkImportRequest, McpServerConfig, PromptRef, QuestionAnswer, RefGroupId, ResourceToggleRequest, ScopeCapabilityRequest, Settings, SideChatRequest, SkillPersistentRequest } from '@howlness/protocol';
import { REF_GROUPS, checkDeepSeekKey, checkOpenRouterKey, isRefKind, messageQuote, quotePreview, readQuotes } from '@howlness/protocol';
import { ApiServer, HttpError, jsonBody } from './server.js';
import { costPeriod, readCostReview } from './cost-query.js';
import type { CostReview } from '@howlness/protocol';
import { EventHub, type EventInput } from './ws.js';
import { BOOT_ID, DEV_BUILD, paths, randomToken, uuid, VERSION } from './paths.js';
import { ensureDir } from './store.js';
import { SettingsStore, deepSeekKey, deepSeekKeyHint, deepSeekKeyProblem, openRouterKey, openRouterKeyHint, openRouterKeyProblem, useDeepSeekKey, useOpenRouterKey } from './config.js';
import { allowedCatalog } from './model-allow.js';
import { ScopeStore } from './scopes.js';
import { INSTRUCTIONS_FILE, instructionsEtag, memberRepo, readInstructions, refreshInstructions, writeInstructions } from './multi-repo.js';
import { adoptShellPath } from './shell-path.js';
import { AttachmentStore } from './attachments.js';
import { TimelineStore } from './timeline.js';
import { NO_WORKSPACE_MASTER, SessionHost } from './sessions.js';
import { SecretStore, setSecretStore } from './secrets.js';
import { RunManager } from './runs.js';
import { LocalEnvs } from './env/localenv.js';
import { registerWorkspaceEnvRoutes } from './env/routes.js';
import { COPILOT_ONLY, EDITION } from './edition.js';
import { ModelHost, ensureKeyEnv, FAKE_MODEL } from './pi/runtime.js';
import { CopilotHost } from './copilot/host.js';
import { CopilotQuotaMeter } from './copilot/quota.js';import { ReviewStore, reviewSessionPort, type FocusInput } from './reviews.js';
import { ReviewCosts } from './review-cost.js';
import { ReviewGroups } from './review-groups.js';
import { reviewJiraKeys } from './review-criteria.js';
import { SessionTracker, type TrackerSessionFact } from './session-tracker.js';
import { BrowserHost } from './ui/browser.js';
import { gitChanges, listFiles, listTree, readTextFile, referencedFile, searchFiles, writeTextFile } from './files.js';
import { TerminalManager, terminalSupported } from './pty.js';
import { runCommand } from './terminal.js';
import { readNotes, writeNotes } from './notes.js';
import { previewHeaders, RepoArtifactStore } from './repo-artifacts.js';
import { findImageFile, imageHeaders, inlineHtmlImages } from './image-files.js';
import { buildCanvasSdkScript, injectCanvasSdk } from './canvas-sdk.js';
import { handleMcp } from './mcp-artifacts.js';
import { memoryBridge, memoryInstruction, MemoryTurns, ScopeMemory } from './memory.js';
import { UserMemoryStore, userMemoryBridge, userMemoryInstruction, userMemoryLimits, userMemoryWritesOn } from './user-memory.js';
import { branchChanges, diff as gitDiff, fileDiff } from './git.js';
import { parseDraftAttachments } from './references.js';
import { GitHubHosts } from './hosts.js';
import { feedbackService } from './feedback.js';
import { releaseService, ReleaseError } from './releases.js';
import { userName } from './github.js';
import { deleteAgent, installAgentFromGithub, invalidateAgents, listAgents, migrateLegacyPresets, readAgent, restoreAgent, revertAgent, saveAgent } from './agents.js';
import { applyScopeCapability, clearScopeCapabilities, scopeCapabilitiesView } from './capabilities.js';
import { removeScopeCapabilities, scopeCopilotOff, scopeOverrideCount } from './capability-scope.js';
import { deleteSkill, ensureBuiltinSkills, installSkillFromGithub, invalidateSkills, listSkills, readSkill, restoreSkill, revertSkill, saveSkill } from './skills.js';
import { deleteMcpServer, getMcpServer, importMcpDetailed, importMcpServers, listMcpServers, mcpConfigErrors, restoreMcpServer, revertMcpServer, saveMcpServer, toggleMcpServer, trustMcpServer } from './mcp.js';
import { probeMcpServer } from './pi/mcp.js';
import { copilotHome, copilotResourceStatus } from './copilot/resources.js';
import { copilotAppInstalled, copyAppSessionState, folderOfAppSession, listAppFolders, readAppSession } from './copilot/app-sessions.js';
import { invalidateCopilotCli, listCopilotCli, syncToggleIntoCopilot, toggleCopilotCli, withPersistentState } from './copilot/cli-resources.js';
import { readCopilotFile, restoreCopilotFile, revertCopilotFile, saveCopilotFile, withEditState } from './copilot/edit-files.js';
import { importFromCopilot } from './copilot/import.js';
import { resourceOrigins, setSkillsPersistent, toggleResources } from './resource-toggle.js';
import { bulkInstallAgents, bulkInstallSkills } from './bulk-import.js';
import { installKubernetesPreset, migrateKubernetesPresetEntry } from './mcp-kubernetes.js';
import { installJiraPreset } from './mcp-jira.js';
import { JiraRefs } from './jira-refs.js';
import { mcpPresets } from './mcp-presets.js';
import { cliToolDef, cliToolPatch } from './cli-tools.js';
import { CliInstaller, detectTools } from './cli-tools-detect.js';
import { registerOpenSpec } from './features/openspec/index.js';
import { customizeDir, migrateToHome } from './home.js';
import { registerHooks } from './features/hooks/index.js';
import { prCommentsService, registerSourceControl } from './source-control.js';
import { openTarget, useVsCodePath, vsCodePathProblem } from './open-target.js';
import { parseViewableKind, viewResource } from './resource-view.js';

function releaseFailure(error: unknown): HttpError {
  if (error instanceof ReleaseError) return new HttpError(error.status, error.message);
  return new HttpError(502, error instanceof Error ? error.message : String(error));
}

async function main(): Promise<void> {
  if (HEADLESS && COPILOT_ONLY) throw new Error('Headless mode requires the full Howlness edition.');
  if (HEADLESS && !process.env.HOWLNESS_DATA_DIR?.trim()) throw new Error('Set HOWLNESS_DATA_DIR to a dedicated headless data directory.');
  const t0 = performance.now();
  // The shell's hidden-browser address and token: taken out of the environment before any child process can inherit them.
  configureWebBridge();
  // Before anything looks for a program or starts one.
  await adoptShellPath();
  const stage = (name: string) => {
    if (process.env.HOWLNESS_DEBUG) console.error(`[engine] ${name}: ${(performance.now() - t0).toFixed(0)}ms`);
  };
  ensureDir(paths.root());
  ensureDir(paths.piSessions());
  ensureDir(paths.attachments());
  ensureDir(paths.reviews());
  ensureDir(paths.memory());
  // What the user added moves to ~/.howlness/customize once; the data folder keeps its copy as a fallback.
  const moved = migrateToHome();
  if (moved.error) console.error(`[engine] could not copy agents, skills and MCP servers to ${customizeDir()}: ${moved.error}`);
  else if (moved.copied.length) console.error(`[engine] copied ${moved.copied.join(', ')} to ${customizeDir()}`);
  ensureBuiltinSkills();
  migrateLegacyPresets();
  // A Kubernetes MCP entry an earlier version pointed at the program it shipped or installed in the data folder, now
  // gone: rewrite it to the npx entry (a working or hand-made entry is left alone).
  migrateKubernetesPresetEntry();
  ensureKeyEnv();
  stage('dirs');

  const hub = new EventHub();
  const headless = HEADLESS ? new HeadlessTurns(hub) : undefined;
  const settings = new SettingsStore();
  useVsCodePath(() => settings.get().vscodePath);
  const jiraRefs = new JiraRefs({ base: () => settings.get().jiraBaseUrl ?? process.env.JIRA_URL, token: () => process.env.JIRA_PERSONAL_TOKEN });
  // Stored secrets go into the engine's environment (so shell commands can use
  // them by name) and are set as the source the outbound paths mask from.
  const secrets = new SecretStore();
  setSecretStore(secrets);
  secrets.applyEnv();
  const scopes = new ScopeStore();
  /** Where a file of a scope is read: an OpenSpec change's files can be in its own checkout (features/openspec/homes.ts). */
  let changeFileRoot: ((scope: Scope, file: string) => string) | null = null;
  const fileRoot = (scope: Scope, file: string): string => changeFileRoot?.(scope, file) ?? scope.path;
  // Every repo or folder has an agent memory (5.1): one small file per scope,
  // shared by its sessions and shown to each of them when it opens.
  const memory = new ScopeMemory();
  const memoryTurns = new MemoryTurns();
  // What the agents know about the user (notes and a glossary): one file for every scope (Settings > You).
  const userMemory = new UserMemoryStore(paths.userMemory(), () => userMemoryLimits(settings.get()));
  hub.subscribe((event) => {
    if (event.type === 'run.start') memoryTurns.started(event.sessionId, event.runId);
  });
  scopes.use({ removed: (id) => memory.remove(id) });
  // A workspace's capability overrides die with it, like its memory and artifacts.
  scopes.use({ removed: (id) => removeScopeCapabilities(id) });
  scopes.use({ cloneChanged: (id, clone) => hub.publish({ type: 'scope.clone', sessionId: '', scopeId: id, clone }) });
  const attachments = new AttachmentStore();
  const timeline = new TimelineStore();
  const models = new ModelHost();
  // The Copilot CLI backend is independent of the PI runtime: it starts its own
  // ACP server lazily, so switching backends never needs an engine restart.
  const copilot = new CopilotHost({ settings });
  // Loading the PI SDK is by far the slowest part of boot (its entry point
  // re-exports the whole CLI and TUI, seconds of module evaluation), so it is
  // started after the HTTP server is reachable; see `bootModels` below.
  const ui = new BrowserHost();
  // Each repo's Artifacts tab (repo-artifacts.ts). The session lookup is late-bound: the host is created next.
  let sessionsRef: SessionHost | null = null;
  let engineUrl: string | null = null;
  const artifacts = new RepoArtifactStore({
    onChange: (scopeId, list, openArtifactId) => hub.publish({
      type: 'artifacts',
      sessionId: '',
      scopeId,
      ...list,
      ...(openArtifactId ? { openArtifactId } : {}),
    } as EventInput),
    sessionExists: (sessionId) => sessionsRef?.hasSession(sessionId) ?? true,
  });
  scopes.use({ removed: (id) => artifacts.removeScope(id) });
  const sessions = new SessionHost({
    artifacts,
    engineUrl: () => engineUrl,
    hub,
    timeline,
    scopes,
    settings,
    models,
    copilot,
    attachments,
    secrets,
    ui: HEADLESS ? undefined : ui,
    headless,
  });
  sessionsRef = sessions;
  // The account's monthly Copilot quota: read in the background (see copilot/quota.ts), pushed when it changes, and
  // read again when a Copilot turn ends.
  const copilotQuota = new CopilotQuotaMeter({
    host: () => {
      const status = copilot.cachedStatus();
      return status?.signedIn ? status.host : null;
    },
    onChange: (quota) => hub.publish({ type: 'copilot.quota', sessionId: '', quota }),
  });
  // The window reads the state once as it opens, usually before the first probe of the CLI has finished, so the
  // figure cannot wait for a later state read: every probe of the CLI's status (boot, a re-check, signing in or out)
  // lets the meter read again when the host changed or no figure is known.
  copilot.onStatus(() => copilotQuota.touch());
  hub.subscribe((event) => {
    if (event.type === 'run.end' && sessions.summaries().some((item) => item.id === event.sessionId && item.backend === 'copilot')) {
      copilotQuota.afterTurn();
    }
  });  // What is known about the user comes first: it applies to every session, scope or not, and the folder's own memory
  // (below) is read after it. Without agent writes it is read-only, and with nothing in it there is nothing to show.
  sessions.addPromptContributor(() => userMemoryInstruction(userMemory.notes(), userMemory.glossary(), {
    limits: userMemory.limits,
    tools: true,
    writes: userMemoryWritesOn(settings.get()),
  }));
  sessions.addToolHostContributor(({ record }) => ({
    userMemory: userMemoryBridge({
      store: () => userMemory,
      enabled: () => userMemoryWritesOn(settings.get()),
      turn: () => memoryTurns.current(record.id),
      onWrite: () => hub.publish({ type: 'user_memory.changed', sessionId: '' }),
    }),
  }));
  // The memory every session of a scope is shown when it opens, and the
  // memory_* tools it keeps it with. A tagged OpenSpec session gets it too:
  // one memory per folder, not one per feature. The Copilot CLI backend has no
  // howlness tools, so it is read-only there.
  sessions.addPromptContributor(({ record, scope }) => {
    if (!scope) return null;
    const store = memory.store(scope.id);
    // Copilot sessions reach memory_* over the engine's MCP endpoint too (COPILOT_MCP_TOOLS).
    return memoryInstruction(store.list(), { tools: true, max: store.max });
  });
  sessions.addToolHostContributor(({ record, scope }) => {
    if (!scope) return null;
    return {
      memory: memoryBridge({
        store: () => memory.store(record.scopeId),
        turn: () => memoryTurns.current(record.id),
        onWrite: () => hub.publish({ type: 'memory.changed', sessionId: '', scopeId: record.scopeId }),
      }),
    };
  });

  // The one environment store: a workspace's Run and an OpenSpec change's env use the same code.
  const envs = new LocalEnvs();
  const runs = new RunManager(scopes, sessions, envs, () => settings.get());
  const hosts = new GitHubHosts(settings);
  const reviews = new ReviewStore(scopes, reviewSessionPort(sessions), {
    onFindings: (input) => sessions.hookReviewFindings(input),
    searchJira: (key) => hosts.searchJira(key),
    criteria: (key, options) => jiraRefs.get(key, options),
  });
  // What reviews and review groups cost: their sessions (sub-agents and side chats included) plus what deleted ones cost.
  const reviewCosts = new ReviewCosts({ sessions: () => [...sessions.summaries(), ...sessions.sideChats()] });
  sessions.addRemoveListener((removed, all) => reviewCosts.keep(removed, all));
  const reviewGroups = new ReviewGroups({
    reviews, sessions: reviewSessionPort(sessions), criteria: (key, options) => jiraRefs.get(key, options), costs: reviewCosts,
  });
  // The Sessions Tracker (ADR-0111): groups the visible sessions by goal with one cheap model call and keeps the map
  // at the top of Ctrl+P. It adds the Jira key a review or review group carries to the facts; the tracker itself only
  // sees titles, workspaces, tags and one-line results, never a conversation.
  const trackerFacts = (): TrackerSessionFact[] => sessions.trackerFacts().map((fact) => {
    if (!fact.reviewId && !fact.groupId) return fact;
    let jiraKey: string | null = null;
    let reviewLabel: string | null = null;
    if (fact.reviewId) {
      try {
        const review = reviews.get(fact.reviewId);
        jiraKey = reviewJiraKeys(review)[0] ?? null;
        reviewLabel = `${review.repo}#${review.number}`;
      } catch {
        // A review no longer in the list leaves its session as an ordinary one.
      }
    }
    if (!jiraKey && fact.groupId) {
      try {
        const group = reviewGroups.get(fact.groupId);
        jiraKey = group.key;
        reviewLabel = reviewLabel ?? group.key;
      } catch {
        // Same for a removed review group.
      }
    }
    return { ...fact, jiraKey, reviewLabel };
  });
  const tracker = new SessionTracker({
    hub,
    settings,
    file: paths.sessionTracker(),
    port: {
      facts: trackerFacts,
      isTracked: (id) => sessions.isTrackedSession(id),
      resolveModel: (backend, want) => sessions.resolveTrackerModel(backend, want),
      runModel: (input) => sessions.runTrackerModel(input),
      addRemoveListener: (listener) => sessions.addRemoveListener((removed) => listener(removed.id, !!removed.hookRun || !!removed.sideOf || !!removed.parentId)),
    },
  });
  const cliInstaller = new CliInstaller();
  const feedback = feedbackService();
  const releases = releaseService();

  const token = process.env.HOWLNESS_TOKEN?.trim() || randomToken();
  // A session's shell commands inherit this environment: they must not get the token that opens the API (secret values among it).
  delete process.env.HOWLNESS_TOKEN;
  const server = new ApiServer(token, hub, ['http://localhost:1420', 'http://127.0.0.1:1420', 'app://howlness']);
  // The Terminal tab's shells: they live here, so they outlive the tab and a reload of the window.
  const terminals = new TerminalManager();
  scopes.use({ removed: (id) => terminals.closeScope(id) });
  server.socket('/terminals/', (id, ws) => terminals.attach(id, ws));
  const startedAt = Date.now();

  /** The memory of one scope, for the routes below. */
  const memoryOf = (id: string) => {
    const scope = scopes.get(id);
    if (!scope) throw new HttpError(404, 'scope not found');
    return memory.store(scope.id);
  };
  const changedMemory = (id: string): AgentMemoryState => {
    hub.publish({ type: 'memory.changed', sessionId: '', scopeId: id });
    return memory.store(id).state();
  };

  const changedUserMemory = (): UserMemoryState => {
    hub.publish({ type: 'user_memory.changed', sessionId: '' });
    return userMemory.state(settings.get());
  };

  const state = async (): Promise<AppState> => {
    const current = settings.get();
    const catalog = current.backend === 'copilot' ? copilot.cachedModels() : models.cachedFor(current.backend);
    return {
      version: VERSION,
      devBuild: DEV_BUILD,
      node: process.version,
      dataDir: paths.root(),
      edition: EDITION,
      terminal: terminalSupported(),
      openrouter: !COPILOT_ONLY && !!openRouterKey(),
      // Both PI providers are absent from the Copilot-only install: their keys and key hints are not configuration
      // this edition has.
      openrouterKeyHint: COPILOT_ONLY ? null : openRouterKeyHint(),
      // A key that cannot be an OpenRouter key is never sent (see config.ts), so Settings is where it has to be said.
      openrouterKeyProblem: COPILOT_ONLY ? null : openRouterKeyProblem(),
      deepseek: !COPILOT_ONLY && !!deepSeekKey(),
      deepseekKeyHint: COPILOT_ONLY ? null : deepSeekKeyHint(),
      deepseekKeyProblem: COPILOT_ONLY ? null : deepSeekKeyProblem(),
      mock: FAKE_MODEL,
      bootId: BOOT_ID,
      backend: current.backend,
      copilot: copilot.cachedStatus(),
      copilotQuota: copilotQuota.cached(),
      todaySpend: sessions.todaySpend(),
      todaySpendByBackend: sessions.todaySpendByBackend(),
      sessionTracker: tracker.snapshot(),
      scopes: scopes.list(),
      sessions: sessions.summaries(),
      sideChats: sessions.sideChats(),
      runs: await runs.list(scopes.list().map((scope) => scope.id)),
      // The catalogue every picker reads: only the models the backend allows (see Settings.allowedModels). The Settings
      // editor asks /api/models?all=1 for the full one, and nothing else does.
      models: allowedCatalog(current, current.backend, catalog),
      presets: sessions.presets(),
      // Read from small per-scope files: cheap enough for the Capabilities tab's badge on every state read.
      capabilityOverrides: Object.fromEntries(scopes.list().map((scope) => [scope.id, scopeOverrideCount(scope.id)])),
      settings: current,
    };
  };

  /** A multi-repo workspace by id, or a 404/400. */
  const groupScope = (id: string) => {
    const scope = scopes.get(id);
    if (!scope) throw new HttpError(404, 'scope not found');
    if (!scope.members) throw new HttpError(400, `${scope.label} is not a multi-repo workspace`);
    return scope;
  };

  /** Rewrites the generated block of a multi-repo workspace's instructions (the rest stays the user's) and returns the text. */
  const syncInstructions = (groupId: string): string => {
    const group = groupScope(groupId);
    const previous = readInstructions(group.path);
    const next = refreshInstructions(previous, group.label, scopes.membersOf(group).map(memberRepo));
    if (next !== previous) writeInstructions(group.path, next);
    return next;
  };

  /** The workspace's one Workspace Master, created idle on first use (POST /api/scopes/:id/workspace-master, and its legacy /orchestrator path). */
  const ensureWorkspaceMasterRoute = async ({ params, body }: { params: Record<string, string>; body: unknown }) => {
    const scope = scopes.get(params.id!);
    if (!scope) throw new HttpError(404, 'scope not found');
    // The app's own folder holds the sessions that belong to no workspace: no Workspace Master leads it.
    if (scope.internal) throw new HttpError(409, NO_WORKSPACE_MASTER);
    // A multi-repo workspace has none either: each of its repos keeps its own (ADR-0062).
    if (scope.members) throw new HttpError(409, 'A multi-repo workspace has no Workspace Master: open the one of a repo inside it');
    const input = body ? jsonBody<{
      model?: string | null; thinking?: string | null; mode?: string | null; approvals?: ApprovalMode | null;
      contextLimit?: number | null; contextTier?: import('@howlness/protocol').ContextTier | null;
    }>(body) : {};
    return sessions.ensureWorkspaceMaster(scope, {
      model: input.model, thinking: input.thinking, mode: input.mode, approvals: input.approvals ?? null,
      contextLimit: input.contextLimit, contextTier: input.contextTier,
    });
  };

  server
    .get('/api/health', () => ({ ok: true, version: VERSION, node: process.version, bootId: BOOT_ID, uptimeMs: Date.now() - startedAt }))
    // A state read keeps the cached quota fresh: the first one after boot starts the read, later ones renew it.
    .get('/api/state', () => {
      copilotQuota.touch();
      return state();
    })
    .get('/api/models', async ({ url }) => {
      // An open session keeps the backend it started on, so its picker may need the other catalog.
      const asked = url.searchParams.get('backend');
      const wanted: BackendId = COPILOT_ONLY
        ? 'copilot'
        : asked === 'copilot' || asked === 'deepseek' || asked === 'openrouter' ? asked : settings.get().backend;
      const catalog = wanted === 'copilot' ? await copilot.listModels() : await models.listFor(wanted);
      // A picker only offers what the backend allows; the whitelist editor needs the whole catalogue to tick in.
      if (url.searchParams.get('all') === '1') return { models: catalog };
      return { models: allowedCatalog(settings.get(), wanted, catalog) };
    })
    .get('/api/costs', ({ url }) => {
      const query = costPeriod(url, settings.get().backend);
      const workspace = url.searchParams.get('workspace');
      if (workspace && !scopes.get(workspace)) throw new HttpError(404, 'scope not found');
      const bucket = url.searchParams.get('bucket');
      if (bucket !== 'hour' && bucket !== 'day' && bucket !== 'month') throw new HttpError(400, 'bucket must be hour, day or month');
      return sessions.costs({ ...query, workspace, bucket });
    })
    .get('/api/costs/internals', ({ url }) => {
      const { backend, from, to } = costPeriod(url, settings.get().backend);
      return sessions.costInternals(backend, from, to);
    })
    .get('/api/sessions/:id/costs', ({ params }) => sessions.sessionCosts(params.id!))
    .get('/api/sessions/:id/cost-hint', ({ params }) => ({ hint: sessions.costHint(params.id!) }))
    .delete('/api/sessions/:id/cost-hint', ({ params }) => {
      sessions.dismissCostHint(params.id!);
      return { ok: true };
    })
    .post('/api/sessions/:id/rating', ({ params, body }) => {
      const input = jsonBody<{ itemId?: string; value?: unknown }>(body);
      return { item: sessions.rateReply(params.id!, String(input.itemId ?? ''), input.value) };
    })
    .get('/api/copilot/status', async () => copilot.status(true))
    // `scopeId` asks for one workspace's answer (its overrides on top of Configure); the Configure page leaves it out.
    .get('/api/skills', ({ url }) => ({ skills: listSkills(url.searchParams.get('cwd') ?? '', url.searchParams.get('scopeId')) }))
    .get('/api/skills/:name/content', ({ params, url }) => readSkill(url.searchParams.get('cwd') ?? '', params.name))
    .put('/api/skills/:name/content', ({ params, body }) => {
      const input = jsonBody<{ content?: string; target?: 'user' | 'project'; cwd?: string; overwrite?: boolean }>(body);
      if (!input.content) throw new HttpError(400, 'the skill content is required');
      return saveSkill({
        cwd: input.cwd ?? '',
        name: params.name,
        content: input.content,
        target: input.target === 'project' ? 'project' : 'user',
        overwrite: input.overwrite,
      });
    })
    .post('/api/skills', ({ body }) => {
      const input = jsonBody<{ content?: string; target?: 'user' | 'project'; cwd?: string; overwrite?: boolean }>(body);
      if (!input.content) throw new HttpError(400, 'the skill content is required');
      return saveSkill({
        cwd: input.cwd ?? '',
        content: input.content,
        target: input.target === 'project' ? 'project' : 'user',
        overwrite: input.overwrite,
      });
    })
    .delete('/api/skills/:name', ({ params, url }) => {
      const target = url.searchParams.get('target');
      deleteSkill(url.searchParams.get('cwd') ?? '', params.name, target === 'project' ? 'project' : undefined);
      return { ok: true };
    })
    .post('/api/skills/:name/revert', ({ params, url }) => {
      if (!revertSkill(params.name, url.searchParams.get('cwd') ?? '')) throw new HttpError(404, 'that skill has no edit to revert');
      return { ok: true };
    })
    .post('/api/skills/:name/restore', ({ params, url }) => {
      if (!restoreSkill(params.name, url.searchParams.get('cwd') ?? '')) throw new HttpError(404, 'that skill has no edit to restore');
      return { ok: true };
    })
    .post('/api/skills/bulk', ({ body }) => bulkInstallSkills(jsonBody<BulkInstallRequest>(body)))
    .post('/api/skills/install', async ({ body }) => installSkillFromGithub(installInput(jsonBody<AssetInstallRequest>(body))))
    .get('/api/agents', ({ url }) => ({ agents: listAgents(url.searchParams.get('cwd') ?? '', url.searchParams.get('scopeId')) }))
    .get('/api/agents/:id/content', ({ params, url }) => readAgent(url.searchParams.get('cwd') ?? '', params.id))
    .put('/api/agents/:id/content', ({ params, body }) => {
      const input = jsonBody<{ content?: string; target?: 'user' | 'project'; cwd?: string; overwrite?: boolean }>(body);
      if (!input.content) throw new HttpError(400, 'the persona content is required');
      return saveAgent({
        cwd: input.cwd ?? '',
        id: params.id,
        content: input.content,
        target: input.target === 'project' ? 'project' : 'user',
        overwrite: input.overwrite,
      });
    })
    .post('/api/agents', ({ body }) => {
      const input = jsonBody<{ content?: string; target?: 'user' | 'project'; cwd?: string; overwrite?: boolean }>(body);
      if (!input.content) throw new HttpError(400, 'the persona content is required');
      return saveAgent({
        cwd: input.cwd ?? '',
        content: input.content,
        target: input.target === 'project' ? 'project' : 'user',
        overwrite: input.overwrite,
      });
    })
    .delete('/api/agents/:id', ({ params, url }) => {
      deleteAgent(url.searchParams.get('cwd') ?? '', params.id);
      return { ok: true };
    })
    .post('/api/agents/:id/revert', ({ params, url }) => {
      if (!revertAgent(params.id, url.searchParams.get('cwd') ?? '')) throw new HttpError(404, 'that persona has no edit to revert');
      return { ok: true };
    })
    .post('/api/agents/:id/restore', ({ params, url }) => {
      if (!restoreAgent(params.id, url.searchParams.get('cwd') ?? '')) throw new HttpError(404, 'that persona has no edit to restore');
      return { ok: true };
    })
    .post('/api/agents/bulk', ({ body }) => bulkInstallAgents(jsonBody<BulkInstallRequest>(body)))
    .post('/api/agents/install', async ({ body }) => installAgentFromGithub(installInput(jsonBody<AssetInstallRequest>(body))))
    .get('/api/mcp', ({ url }) => {
      const cwd = url.searchParams.get('cwd') ?? '';
      return { servers: listMcpServers(cwd), errors: mcpConfigErrors(cwd) };
    })
    .get('/api/mcp/:name', ({ params, url }) => getMcpServer(url.searchParams.get('cwd') ?? '', params.name))
    .post('/api/mcp', ({ body }) => {
      const input = jsonBody<{ name?: string; config?: McpServerConfig; target?: 'user' | 'project'; cwd?: string }>(body);
      if (!input.name?.trim()) throw new HttpError(400, 'the MCP server name is required');
      if (!input.config) throw new HttpError(400, 'the MCP server configuration is required');
      return saveMcpServer({ name: input.name, config: input.config, target: input.target, cwd: input.cwd ?? '' });
    })
    .put('/api/mcp/:name', ({ params, body }) => {
      const input = jsonBody<{ config?: McpServerConfig; target?: 'user' | 'project'; cwd?: string }>(body);
      if (!input.config) throw new HttpError(400, 'the MCP server configuration is required');
      return saveMcpServer({ name: params.name, config: input.config, target: input.target, cwd: input.cwd ?? '' });
    })
    .delete('/api/mcp/:name', ({ params, url }) => {
      deleteMcpServer(url.searchParams.get('cwd') ?? '', params.name);
      return { ok: true };
    })
    .post('/api/mcp/:name/revert', ({ params, body }) => revertMcpServer(jsonBody<{ cwd?: string }>(body).cwd ?? '', params.name))
    .post('/api/mcp/:name/restore', ({ params, body }) => restoreMcpServer(jsonBody<{ cwd?: string }>(body).cwd ?? '', params.name))
    .post('/api/mcp/:name/toggle', ({ params, body }) => {
      const input = jsonBody<{ enabled?: boolean; cwd?: string }>(body);
      return toggleMcpServer(input.cwd ?? '', params.name, input.enabled === true);
    })
    .post('/api/mcp/:name/trust', ({ params, body }) => {
      const input = jsonBody<{ cwd?: string }>(body);
      return trustMcpServer(input.cwd ?? '', params.name);
    })
    .post('/api/mcp/:name/test', async ({ params, body }) => {
      const input = jsonBody<{ cwd?: string }>(body);
      return probeMcpServer(input.cwd ?? '', params.name);
    })
    .post('/api/mcp/import', ({ body }) => {
      const input = jsonBody<{ json?: string; target?: 'user' | 'project'; cwd?: string } & Partial<McpBulkImportRequest>>(body);
      if (Array.isArray(input.jsons)) {
        // Several documents, with a result per server and an optional dry run for the review table.
        const outcomes = importMcpDetailed({
          cwd: input.cwd ?? '',
          jsons: input.jsons.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0),
          target: input.target,
          overwrite: input.overwrite,
          dryRun: input.dryRun,
          onlyNames: input.onlyNames,
        });
        return { dryRun: input.dryRun === true, outcomes };
      }
      if (!input.json?.trim()) throw new HttpError(400, 'paste the MCP JSON to import');
      return { servers: importMcpServers({ cwd: input.cwd ?? '', json: input.json, target: input.target }) };
    })
    // Configure tab: what the Copilot CLI keeps on this machine, and the on/off switches
    .get('/api/copilot/resources', () => copilotResourceStatus())
    .post('/api/copilot/import', ({ body }) => importFromCopilot(jsonBody<CopilotImportRequest>(body)))
    // Copilot desktop app: its sessions, copied into howlness under the folders they were in
    .get('/api/copilot/app', () => ({ installed: copilotAppInstalled() }))
    .get('/api/copilot/app/sessions', () => {
      if (!copilotAppInstalled()) throw new HttpError(404, 'the Copilot desktop app was not found on this machine');
      return { folders: listAppFolders(sessions.importedAppSessionIds()) };
    })
    .post('/api/copilot/app/import', ({ body }) => {
      const input = jsonBody<CopilotAppImportRequest>(body);
      const ids = [...new Set(Array.isArray(input.sessionIds) ? input.sessionIds.filter((id) => typeof id === 'string') : [])];
      if (ids.length === 0) throw new HttpError(400, 'pick at least one session to import');
      const already = sessions.importedAppSessionIds();
      const outcomes: CopilotAppImportOutcome[] = ids.map((sourceId) => {
        try {
          if (already.has(sourceId)) throw new Error('already imported');
          const folder = folderOfAppSession(sourceId);
          if (!folder) throw new Error('that session is not in the Copilot app');
          const data = readAppSession(sourceId);
          if (!data) throw new Error('the session could not be read');
          const scope = scopes.add({ kind: 'folder', path: folder });
          const newId = uuid();
          const copied = copyAppSessionState(sourceId, newId);
          try {
            const summary = sessions.importAppSession({ scope, sourceId, data, copilotSessionId: copied ? newId : null });
            return { sourceId, sessionId: summary.id, scopeId: scope.id };
          } catch (error) {
            if (copied) fs.rmSync(path.join(copilotHome(), 'session-state', newId), { recursive: true, force: true });
            throw error;
          }
        } catch (error) {
          return { sourceId, error: error instanceof Error ? error.message : String(error) };
        }
      });
      return { outcomes } satisfies CopilotAppImportResult;
    })
    .post('/api/skills/persistent', ({ body }) => setSkillsPersistent(jsonBody<SkillPersistentRequest>(body)))
    .post('/api/resources/toggle', async ({ body }) => {
      const input = jsonBody<ResourceToggleRequest>(body);
      const result = toggleResources(input);
      // Copilot's own entries follow the same switch in the Copilot CLI, so howlness is not a read-only layer on it.
      if (input.kind !== 'agent') {
        await syncToggleIntoCopilot(copilot, input, result, resourceOrigins(input.kind, input.cwd ?? '')).catch(() => undefined);
      }
      return result;
    })
    // Copilot backend: the CLI's own skills and MCP servers, switched through the CLI itself
    .get('/api/copilot/cli-resources', async ({ url }) => {
      const resources = await listCopilotCli(copilot, url.searchParams.get('cwd') ?? '');
      const scopeId = url.searchParams.get('scopeId');
      return { ...resources, skills: withPersistentState(withEditState(resources.skills), url.searchParams.get('cwd') ?? '', scopeId) };
    })
    // A Copilot skill or agent file the editor opens by path (plugin and personal skills the CLI lists).
    .get('/api/edits/file', ({ url }) => readCopilotFile(url.searchParams.get('path') ?? ''))
    .put('/api/edits/file', ({ body }) => {
      const input = jsonBody<{ path?: string; content?: string }>(body);
      if (!input.content) throw new HttpError(400, 'the file content is required');
      return editedCopilotFile(saveCopilotFile(input.path ?? '', input.content));
    })
    .post('/api/edits/file/revert', ({ body }) => editedCopilotFile(revertCopilotFile(jsonBody<{ path?: string }>(body).path ?? '')))
    .post('/api/edits/file/restore', ({ body }) => editedCopilotFile(restoreCopilotFile(jsonBody<{ path?: string }>(body).path ?? '')))
    .post('/api/copilot/cli-resources/toggle', async ({ body }) => {
      try {
        return await toggleCopilotCli(copilot, jsonBody<CopilotCliToggleRequest>(body));
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : String(error));
      }
    })
    // one-click MCP servers (`/api/mcp/:name` would swallow `/api/mcp/presets`)
    .get('/api/mcp-presets', () => ({ presets: mcpPresets({ jiraUrl: settings.get().jiraBaseUrl ?? null }) }))
    .post('/api/mcp-presets/kubernetes/install', async () => installKubernetesPreset())
    .post('/api/mcp-presets/jira/install', async () => installJiraPreset({ jiraUrl: settings.get().jiraBaseUrl ?? null }))
    // CLI tools (kubectl, aws, gh, git): what sessions may do with each, what is installed, and a one-click install
    .get('/api/cli-tools', async () => ({ tools: await detectTools(settings.get().cliTools) }))
    .post('/api/cli-tools/:id', ({ params, body }) => {
      if (!cliToolDef(params.id)) throw new HttpError(404, `There is no CLI tool called ${params.id}.`);
      const input = jsonBody<{ mode?: unknown; selected?: unknown; allowed?: unknown }>(body);
      const parsed = cliToolPatch(input);
      if ('error' in parsed) throw new HttpError(400, parsed.error);
      settings.save({ cliTools: { [params.id]: parsed.patch } });
      return { ok: true };
    })
    .get('/api/cli-tools/:id/install', ({ params }) => cliInstaller.state(params.id))
    .post('/api/cli-tools/:id/install', ({ params }) => {
      if (!cliToolDef(params.id)) throw new HttpError(404, `There is no CLI tool called ${params.id}.`);
      return cliInstaller.start(params.id);
    })
    .post('/api/settings', ({ body }) => {
      const patch = jsonBody<Partial<Settings> & { openrouterKey?: string; deepseekKey?: string }>(body);
      let keysChanged = false;
      if (!COPILOT_ONLY && typeof patch.openrouterKey === 'string' && patch.openrouterKey.trim()) {
        // A key that cannot be an OpenRouter key never reaches the process, whenever it was stored: the shape check
        // is the same one the desktop's own field and the Electron shell use. An empty key still changes nothing.
        const shape = checkOpenRouterKey(patch.openrouterKey);
        if (!shape.ok) throw new HttpError(400, shape.reason);
        // Kept in the process only: the desktop shell reads the OS keychain at launch.
        useOpenRouterKey(shape.key);
        keysChanged = true;
      }
      if (!COPILOT_ONLY && typeof patch.deepseekKey === 'string' && patch.deepseekKey.trim()) {
        // The same shape check the desktop field and the Electron shell use; a key from another provider is refused
        // here, before it can be stored or reach a provider call.
        const shape = checkDeepSeekKey(patch.deepseekKey);
        if (!shape.ok) throw new HttpError(400, shape.reason);
        useDeepSeekKey(shape.key);
        keysChanged = true;
      }
      if (keysChanged) void models.refreshCache();
      if (Array.isArray(patch.searchRoots)) {
        const roots = patch.searchRoots.filter(Boolean);
        void hosts.refresh(roots);
      }
      if (typeof patch.vscodePath === 'string') {
        const typed = patch.vscodePath.trim().replace(/^(["'])(.*)\1$/, '$2');
        const problem = typed ? vsCodePathProblem(typed) : null;
        if (problem) throw new HttpError(400, problem);
        patch.vscodePath = typed || null;
      }
      const before = settings.get().backend;
      const beforePath = settings.get().copilot?.path ?? null;
      const saved = settings.save({ ...patch, openrouterKey: undefined, deepseekKey: undefined } as Partial<Settings>);
      tracker.settingsChanged();
      // A backend/path change invalidates the cached CLI probe; do it in the
      // background so saving a setting never waits on a process spawn.
      if (saved.backend !== before || (saved.copilot?.path ?? null) !== beforePath) {
        void copilot.status(true).catch((error) => console.error('[copilot] probe failed', error));
      }
      return saved;
    })
    // Ctrl+P opens on the Sessions Tracker: a stale map is refreshed when the palette opens, and this answers at once
    // with the map it has (the fresh one arrives over the event hub as `session-tracker.changed`).
    .post('/api/session-tracker/refresh', ({ body }) => tracker.requestRefresh(!!(body as { force?: boolean } | undefined)?.force))
    .get('/api/hosts', () => ({ hosts: settings.get().hosts, available: hosts.available() }))
    // 'Provide feedback': opens a GitHub issue in howlness's repository with gh; only offered when gh is installed.
    .get('/api/feedback', () => feedback.available())
    .post('/api/feedback', async ({ body }) => {
      try {
        return await feedback.open(jsonBody<unknown>(body));
      } catch (error) {
        // The draft checks and gh's own failures are both things the user can act on, so they answer 400 with the line.
        throw new HttpError(400, error instanceof Error ? error.message : String(error));
      }
    })
    // Published GitHub releases: the latest gives a source checkout its shown version; one version's notes fill the dialog.
    .get('/api/releases/latest', async () => {
      try {
        return await releases.latest();
      } catch (error) {
        throw releaseFailure(error);
      }
    })
    .get('/api/releases/notes', async ({ url }) => {
      try {
        return await releases.notes(url.searchParams.get('version'));
      } catch (error) {
        throw releaseFailure(error);
      }
    })
    .get('/api/github/user-name', async ({ url }) => {
      const host = (url.searchParams.get('host') ?? '').trim().toLowerCase();
      const login = (url.searchParams.get('login') ?? '').trim();
      if (!/^[a-z0-9][a-z0-9.-]*(?::\d{1,5})?$/.test(host)
        || !/^[a-z0-9_.-]+(?:\[bot\])?$/i.test(login)) throw new HttpError(400, 'Invalid GitHub host or login.');
      return userName({ host, login });
    })
    .get('/api/repos', ({ url }) => hosts.repos(url.searchParams.get('q') ?? '', (url.searchParams.get('host') ?? '').trim().toLowerCase()))
    .get('/api/review-pull-requests', ({ url }) => reviews.pullRequests(url.searchParams.get('host') ?? '', url.searchParams.get('repo') ?? ''))

    // secrets the user gives their sessions by name: the value goes straight to
    // the engine, never into the chat, and the API only ever lists names
    // `?scope=<id>` is the workspace: each has its own secrets (older ones saved before that are shared by all).
    .get('/api/secrets', ({ url }) => secrets.state(url.searchParams.get('scope') || null))
    .post('/api/secrets', ({ body }) => {
      const input = jsonBody<{ name?: string; value?: string; scope?: string | null }>(body);
      secrets.set(input.name, input.value, input.scope || null);
      return secrets.state(input.scope || null);
    })
    // The value, for the user to see and edit in the app; the API needs the app's token, which a session never has.
    .get('/api/secrets/:name/value', ({ params, url }) => ({ value: secrets.value(url.searchParams.get('scope') || null, params.name) }))
    .delete('/api/secrets/:name', ({ params, url }) => {
      const scope = url.searchParams.get('scope') || null;
      secrets.delete(params.name, scope);
      return secrets.state(scope);
    })

    // scopes
    .post('/api/scopes', ({ body }) => {
      const input = jsonBody<{ kind: 'repo' | 'folder'; host?: string; repo?: string; path?: string }>(body);
      const scope = scopes.add(input);
      scopes.prepare(scope);
      return scope;
    })
    // Retry a clone that failed (or never ran): starts it again in the background and returns the scope.
    .post('/api/scopes/:id/clone', ({ params }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      void scopes.prepare(scope);
      return scopes.get(params.id);
    })
    .post('/api/scopes/scratch', () => scopes.scratch())
    // What this workspace switched for itself, and the app-wide answer each row inherits.
    .get('/api/scopes/:id/capabilities', async ({ params }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      const view = scopeCapabilitiesView(scope.path, settings.get().cliTools, scope.id, await detectTools(settings.get().cliTools));
      return settings.get().backend === 'copilot'
        ? { ...view, copilotOff: { skills: scopeCopilotOff('skill', scope.id), mcp: scopeCopilotOff('mcp', scope.id) } }
        : view;
    })
    .post('/api/scopes/:id/capabilities', async ({ params, body }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      const request = jsonBody<ScopeCapabilityRequest>(body);
      // On the Copilot backend the skills and servers a workspace can switch are the CLI's own list, plugins included.
      const copilotList = settings.get().backend === 'copilot' && (request.kind === 'skill' || request.kind === 'mcp')
        ? await listCopilotCli(copilot, scope.path).catch(() => null)
        : null;
      const result = applyScopeCapability({
        scopeId: scope.id,
        scopePath: scope.path,
        settings: settings.get(),
        request,
        copilotList: copilotList && !copilotList.error ? copilotList : null,
      });
      hub.publish({ type: 'capabilities.changed', sessionId: '', scopeId: scope.id });
      return result;
    })
    .delete('/api/scopes/:id/capabilities', ({ params }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      clearScopeCapabilities(scope.id);
      hub.publish({ type: 'capabilities.changed', sessionId: '', scopeId: scope.id });
      return { ok: true };
    })
    .post('/api/scopes/order', ({ body }) => scopes.reorder(jsonBody<{ ids: string[] }>(body).ids))
    .post('/api/scopes/:id/rename', ({ params, body }) => {
      const scope = scopes.rename(params.id, jsonBody<{ label: string }>(body).label);
      if (!scope) throw new HttpError(404, 'scope not found');
      return scope;
    })
    .delete('/api/scopes/:id', ({ params }) => {
      const group = scopes.workspaceOf(params.id!);
      const removed = scopes.remove(params.id);
      if (removed && group && group.id !== params.id) syncInstructions(group.id);
      return { removed };
    })
    // Multi-repo workspaces (ADR-0062): a folder the app owns, listing repos that stay normal workspaces.
    .post('/api/scopes/multi-repo', ({ body }) => {
      const input = jsonBody<{ label?: string; members?: string[] }>(body);
      const group = scopes.createGroup(input);
      for (const member of scopes.membersOf(group)) void scopes.prepare(member);
      syncInstructions(group.id);
      return group;
    })
    .put('/api/scopes/:id/members', ({ params, body }) => {
      const group = scopes.setMembers(params.id!, jsonBody<{ members?: string[] }>(body).members);
      for (const member of scopes.membersOf(group)) void scopes.prepare(member);
      syncInstructions(group.id);
      return group;
    })
    .get('/api/scopes/:id/instructions', ({ params }) => {
      const group = groupScope(params.id!);
      const text = syncInstructions(group.id);
      return { text, etag: instructionsEtag(text), path: path.join(group.path, INSTRUCTIONS_FILE) };
    })
    .put('/api/scopes/:id/instructions', ({ params, body }) => {
      const group = groupScope(params.id!);
      const input = jsonBody<{ text?: string; etag?: string; force?: boolean }>(body);
      const text = String(input.text ?? '');
      if (text.length > 200_000) throw new HttpError(413, 'The instructions can have at most 200,000 characters');
      const current = syncInstructions(group.id);
      if (!input.force && input.etag && input.etag !== instructionsEtag(current)) {
        throw new HttpError(409, 'The instructions changed on disk since you opened them');
      }
      writeInstructions(group.path, text);
      const saved = syncInstructions(group.id);
      return { text: saved, etag: instructionsEtag(saved), path: path.join(group.path, INSTRUCTIONS_FILE) };
    })
    // A skill, agent or MCP server read as Markdown, and its folder shown in the file explorer: resolved by name so the
    // caller never supplies a path.
    .get('/api/resources/view', ({ url }) => viewResource(
      parseViewableKind(url.searchParams.get('kind')), url.searchParams.get('name') ?? '', url.searchParams.get('cwd') ?? '', url.searchParams.get('scopeId')))
    .post('/api/resources/open', async ({ body }) => {
      const input = jsonBody<{ kind: string; name: string; cwd?: string; scopeId?: string | null }>(body);
      const view = viewResource(parseViewableKind(input.kind), input.name ?? '', input.cwd ?? '', input.scopeId);
      if (!view.dir) throw new HttpError(404, 'This one ships inside howlness: there is no folder to show.');
      try { await openTarget(view.dir, 'folder'); } catch (error) { throw new HttpError(500, error instanceof Error ? error.message : String(error)); }
      return { ok: true };
    })
    .post('/api/scopes/:id/open', async ({ params, body }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      const input = jsonBody<{ target: 'folder' | 'vscode'; path?: string; line?: number }>(body);
      const target = input.target;
      // A checkout of the change in another folder (Source control columns); else the scope's own folder.
      const dir = input.path && path.isAbsolute(input.path) ? input.path : scope.path;
      try { await openTarget(dir, target === 'vscode' ? 'vscode' : 'folder', input.line); } catch (error) { throw new HttpError(500, error instanceof Error ? error.message : String(error)); }
      return { ok: true };
    })
    .get('/api/scopes/:id/sessions', ({ params }) => ({ sessions: sessions.summaries(params.id) }))
    .post('/api/scopes/:id/sessions', async ({ params, body }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      const input = jsonBody<{
        prompt: string; title?: string; presetId?: string | null; model?: string | null; thinking?: string | null; mode?: string | null;
        contextLimit?: number | null; contextTier?: import('@howlness/protocol').ContextTier | null;
        worktree?: boolean; kind?: 'session' | 'workspace-master' | 'temporary'; attachments?: AttachmentRef[]; skills?: string[]; quotes?: unknown;
        mcp?: string[] | null; approvals?: ApprovalMode | null; cwd?: string;
        /** A caller-chosen id, so the composer's draft becomes this session the moment it appears. */
        sessionId?: string;
        /** The OpenSpec change this session belongs to (a UI action of that change starts it), its stage and the run's subject. */
        openspec?: { change?: string; stage?: string | null; subject?: string | null } | null;
        /** The session that proposed this one (a Next Steps button): it nests under that session as its launcher. */
        launchedBy?: unknown;
        /** A cost review: what the session may read with `read_costs`. */
        costReview?: Partial<CostReview> | null;
      }>(body);
      const quotes = readQuotes(input.quotes);
      if (!quotes) throw new HttpError(400, 'invalid quotes');
      // Quotes with notes are a whole message on their own: the first prompt may be only those.
      if (!input.prompt?.trim() && quotes.length === 0) throw new HttpError(400, 'the first message is required');
      const prompt = input.prompt ?? '';
      const first = quotes[0] ? messageQuote(quotes[0]) : null;
      let launchedBy: string | null = null;
      if (input.launchedBy !== undefined && input.launchedBy !== null) {
        if (typeof input.launchedBy !== 'string' || !input.launchedBy.trim()) throw new HttpError(400, 'launchedBy must be the id of a session');
        launchedBy = input.launchedBy.trim();
        if (launchedBy === input.sessionId) throw new HttpError(400, 'launchedBy cannot be the new session itself');
        const launcher = sessions.record(launchedBy);
        if (!launcher) throw new HttpError(400, `launchedBy: no session ${launchedBy}`);
        if (launcher.scopeId !== scope.id) throw new HttpError(400, 'launchedBy must be a session of the same workspace');
      }
      // 'orchestrator' is the Workspace Master's old name: an older caller asking for it gets the same refusal.
      if (input.kind === 'workspace-master' || String(input.kind) === 'orchestrator') throw new HttpError(400, 'the Workspace Master is opened with POST /api/scopes/:id/workspace-master: a workspace has exactly one');
      if (input.cwd && !fs.existsSync(input.cwd)) throw new HttpError(400, 'that folder does not exist');
      const created = await sessions.create({
        scope,
        ...(input.cwd ? { cwd: input.cwd } : {}),
        title: input.title || prompt.trim().slice(0, 80) || quotePreview(first?.note || first?.text || 'Quote', 80),
        kind: input.kind === 'temporary' ? 'temporary' : 'work',
        prompt,
        ...(input.sessionId ? { id: input.sessionId } : {}),
        ...(launchedBy ? { launchedBy } : {}),
        presetId: input.presetId,
        model: input.model,
        thinking: input.thinking,
        contextLimit: input.contextLimit,
        contextTier: input.contextTier,
        mode: input.mode,
        skills: input.skills ?? [],
        attachments: input.attachments ?? [],
        quotes,
        mcp: Array.isArray(input.mcp) ? input.mcp : undefined,
        approvals: input.approvals ?? null,
        ...(input.costReview ? { costReview: readCostReview(input.costReview, scope.id, settings.get().backend) } : {}),
        worktree: input.worktree === true,
        ...(scope.openspec && typeof input.openspec?.change === 'string' && input.openspec.change
          ? { openspec: { change: input.openspec.change, stage: typeof input.openspec.stage === 'string' ? input.openspec.stage : null, ...(typeof input.openspec.subject === 'string' ? { subject: input.openspec.subject } : {}) } }
          : {}),
      });
      return created.summary;
    })
    // The workspace's one Workspace Master, created idle on first use; the first message goes through the usual message route.
    .post('/api/scopes/:id/workspace-master', ensureWorkspaceMasterRoute)
    // Legacy alias: the route was /orchestrator before the rename; a caller still posting there opens the same session.
    .post('/api/scopes/:id/orchestrator', ensureWorkspaceMasterRoute)
    // The workspace environment: the same env.json/RUNBOOK.md code as a change's env,
    // plus the Run routes the header and the run dialog use.
    .get('/api/scopes/:id/run', async ({ params }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      return runs.state(scope);
    })
    .get('/api/scopes/:id/files', ({ params, url }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      const query = (url.searchParams.get('q') ?? '').trim();
      if (query) return { root: scope.path, entries: searchFiles(scope.path, query) };
      const rel = url.searchParams.get('path') ?? '';
      const rawDepth = url.searchParams.get('depth');
      const parsed = rawDepth === null ? 3 : Number(rawDepth);
      const depth = Number.isFinite(parsed) ? Math.min(6, Math.max(0, Math.trunc(parsed))) : 3;
      return { root: scope.path, entries: listTree(scope.path, rel, depth) };
    })
    // Every file name in the scope, for the UI's links of a name written without its folder (`PromptEditor.svelte`
    // in a message). Only a complete index can promise a name is the workspace's one file of that name.
    .get('/api/scopes/:id/file-names', ({ params }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      return listFiles(scope.path);
    })
    .get('/api/scopes/:id/file', ({ params, url }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      const file = url.searchParams.get('path') ?? '';
      return readTextFile(fileRoot(scope, file), file);
    })
    .get('/api/scopes/:id/referenced-file', ({ params, url }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      const file = url.searchParams.get('path') ?? '';
      return referencedFile(fileRoot(scope, file), file, scopes.list(), scope);
    })
    // The Terminal tab: interactive shells in the scope folder. Output and keystrokes go over /terminals/:id.
    .get('/api/terminals/profiles', () => terminals.profiles())
    .get('/api/scopes/:id/terminals', ({ params }) => {
      if (!scopes.get(params.id)) throw new HttpError(404, 'scope not found');
      return terminals.list(params.id);
    })
    .post('/api/scopes/:id/terminals', async ({ params, body }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      const input = (body ?? {}) as { profile?: unknown; cols?: unknown; rows?: unknown };
      return terminals.create(scope.id, scope.path, {
        profile: typeof input.profile === 'string' ? input.profile : undefined,
        cols: typeof input.cols === 'number' ? input.cols : undefined,
        rows: typeof input.rows === 'number' ? input.rows : undefined,
      });
    })
    .put('/api/terminals/:id', ({ params, body }) => {
      const input = jsonBody<{ title?: unknown }>(body);
      if (typeof input.title !== 'string') throw new HttpError(400, 'title must be a string');
      return terminals.rename(params.id, input.title);
    })
    .post('/api/terminals/:id/restart', ({ params }) => terminals.restart(params.id))
    .delete('/api/terminals/:id', ({ params }) => {
      terminals.close(params.id);
      return { ok: true };
    })
    // The Artifacts tab's terminal: run one command in the scope folder and stream
    // its output back as plain text. Aborting the request kills the process tree.
    .post('/api/scopes/:id/exec', async ({ params, body, res }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      const input = jsonBody<{ command?: unknown }>(body);
      const command = typeof input.command === 'string' ? input.command.trim() : '';
      if (!command) throw new HttpError(400, 'command must be a non-empty string');
      await runCommand(scope.path, command, res);
      return undefined;
    })
    .put('/api/scopes/:id/file', ({ params, body }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      const input = jsonBody<{ path?: unknown; content?: unknown; etag?: unknown; force?: unknown }>(body);
      if (typeof input.path !== 'string' || typeof input.content !== 'string') throw new HttpError(400, 'path and content must be strings');
      // Without an etag the write is unconditional, as it always was; with one, a file changed since is refused (409).
      const etag = typeof input.etag === 'string' ? input.etag : undefined;
      return { ok: true, ...writeTextFile(fileRoot(scope, input.path), input.path, input.content, { etag, force: input.force === true }) };
    })
    .get('/api/scopes/:id/changes', async ({ params, url }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      const base = url.searchParams.get('base');
      return { changes: await gitChanges(scope.path), diff: base ? await gitDiff(scope.path, base) : [] };
    })

    // What the checked-out branch changed against its base (the Files tab of an OpenSpec folder marks M/A/D with it).
    .get('/api/scopes/:id/branch-changes', async ({ params }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      return branchChanges(scope.path);
    })

    // One file's patch against HEAD (mode=head) or the branch base (mode=base), for the Files tab.
    .get('/api/scopes/:id/file-diff', async ({ params, url }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      const file = url.searchParams.get('path') ?? '';
      if (!file || file.startsWith('/') || file.split(/[\\/]/).includes('..')) throw new HttpError(400, 'path must be inside the folder');
      return fileDiff(fileRoot(scope, file), file, url.searchParams.get('mode') === 'base' ? 'base' : 'head');
    })

    // My Notes: the user's own document. Only this UI writes it; a session can
    // read it through its read_my_notes tool and is told not to treat it as work.
    .get('/api/scopes/:id/notes', ({ params }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      return readNotes(scope.id);
    })
    .put('/api/scopes/:id/notes', ({ params, body }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      const input = jsonBody<{ content?: unknown }>(body);
      if (typeof input.content !== 'string') throw new HttpError(400, 'content must be a string');
      return writeNotes(scope.id, input.content);
    })

    // The scope's agent memory (5.1): what its sessions are shown when they open
    // and what they keep with memory_save. The user reads and edits it here.
    .get('/api/scopes/:id/memory', ({ params }): AgentMemoryState => memoryOf(params.id!).state())
    .post('/api/scopes/:id/memory', ({ params, body }): AgentMemoryState => {
      const raw = jsonBody<{ text?: unknown; priority?: unknown }>(body);
      memoryOf(params.id!).add({ text: raw.text, priority: raw.priority, by: 'user' });
      return changedMemory(params.id!);
    })
    .put('/api/scopes/:id/memory/:memoryId', ({ params, body }): AgentMemoryState => {
      const raw = jsonBody<{ text?: unknown; priority?: unknown }>(body);
      memoryOf(params.id!).update(params.memoryId!, { text: raw.text, priority: raw.priority, by: 'user' });
      return changedMemory(params.id!);
    })
    // The user can delete every note at once (the Memory tab's "Clear all").
    .delete('/api/scopes/:id/memory', ({ params }): AgentMemoryState => {
      memoryOf(params.id!).clear();
      return changedMemory(params.id!);
    })
    // The user can delete any note, whatever its priority.
    .delete('/api/scopes/:id/memory/:memoryId', ({ params }): AgentMemoryState => {
      memoryOf(params.id!).remove(params.memoryId!, { force: true });
      return changedMemory(params.id!);
    })

    // What the agents know about the user (Settings > You): notes and a glossary shared by every scope. The user reads,
    // edits and deletes here; the limits and the agent-writes switch are `settings.userMemory` (POST /api/settings).
    .get('/api/user-memory', (): UserMemoryState => userMemory.state(settings.get()))
    .post('/api/user-memory/notes', ({ body }): UserMemoryState => {
      const raw = jsonBody<{ text?: unknown; kind?: unknown }>(body);
      userMemory.addNote({ text: raw.text, kind: raw.kind, by: 'user' });
      return changedUserMemory();
    })
    .put('/api/user-memory/notes/:noteId', ({ params, body }): UserMemoryState => {
      const raw = jsonBody<{ text?: unknown; kind?: unknown }>(body);
      userMemory.updateNote(params.noteId!, { text: raw.text, kind: raw.kind, by: 'user' });
      return changedUserMemory();
    })
    .delete('/api/user-memory/notes/:noteId', ({ params }): UserMemoryState => {
      userMemory.removeNote(params.noteId!);
      return changedUserMemory();
    })
    // A new term, or the meaning of an existing one rewritten.
    .post('/api/user-memory/glossary', ({ body }): UserMemoryState => {
      const raw = jsonBody<{ term?: unknown; meaning?: unknown; aliases?: unknown }>(body);
      userMemory.setEntry({ term: raw.term, meaning: raw.meaning, aliases: raw.aliases, by: 'user' });
      return changedUserMemory();
    })
    .put('/api/user-memory/glossary/:term', ({ params, body }): UserMemoryState => {
      const raw = jsonBody<{ term?: unknown; meaning?: unknown; aliases?: unknown }>(body);
      userMemory.updateEntry(params.term!, { term: raw.term, meaning: raw.meaning, aliases: raw.aliases, by: 'user' });
      return changedUserMemory();
    })
    .delete('/api/user-memory/glossary/:term', ({ params }): UserMemoryState => {
      userMemory.removeEntry(params.term!);
      return changedUserMemory();
    })
    .delete('/api/user-memory', (): UserMemoryState => {
      userMemory.clear();
      return changedUserMemory();
    })

    // The repo's Artifacts tab: what sessions published (mockups, prototypes, reports), kept in the app data folder.
    .get('/api/scopes/:id/artifacts', ({ params }) => {
      const scope = scopes.get(params.id);
      if (!scope) throw new HttpError(404, 'scope not found');
      sessions.migrateArtifacts(scope.id);
      return artifacts.list(scope.id);
    })
    .get('/api/scopes/:id/artifacts/:artifactId', ({ params }) => {
      sessions.migrateArtifacts(params.id!);
      return artifacts.read(params.id!, params.artifactId!);
    })
    // The bytes, with the app token: to download, or to copy an image.
    .get('/api/scopes/:id/artifacts/:artifactId/raw', ({ params, url, res }) => {
      const { artifact, data } = artifacts.bytes(params.id!, params.artifactId!);
      res.writeHead(200, { ...previewHeaders(artifact, url.searchParams.get('download') === '1'), 'content-length': data.length });
      res.end(data);
      return undefined;
    })
    // The user's edit of a text artifact; `etag` refuses a stale save (409) so an agent's newer write is not lost.
    .put('/api/scopes/:id/artifacts/:artifactId', ({ params, body }) => {
      const input = jsonBody<{ content?: unknown; etag?: unknown; force?: unknown; sessionId?: unknown }>(body);
      const sessionId = typeof input.sessionId === 'string' && sessions.hasSession(input.sessionId) ? input.sessionId : null;
      return artifacts.write(params.id!, params.artifactId!, { content: input.content, etag: input.etag, force: input.force === true }, { by: 'user', sessionId });
    })
    .delete('/api/scopes/:id/artifacts/:artifactId', ({ params }) => artifacts.remove(params.id!, params.artifactId!))
    // Several at once (select mode, Delete all): one write and one `artifacts` event instead of one per artifact.
    .post('/api/scopes/:id/artifacts/delete', ({ params, body }) => {
      const input = jsonBody<{ ids?: unknown }>(body);
      if (!Array.isArray(input.ids) || input.ids.some((id) => typeof id !== 'string')) throw new HttpError(400, 'ids must be a list of artifact ids');
      return artifacts.removeMany(params.id!, input.ids as string[]);
    })

    // A picture markdown points at by path (ADR-0115): relative to the session's folder, then the scope's.
    .get('/api/images', ({ url, res }) => {
      const sessionId = url.searchParams.get('session') ?? '';
      const found = findImageFile(url.searchParams.get('path') ?? '', [
        sessionId ? sessions.cwdOf(sessionId) : null,
        scopes.get(url.searchParams.get('scope') ?? '')?.path,
      ]);
      if (!found) throw new HttpError(404, 'image not found');
      const bytes = fs.readFileSync(found.file);
      res.writeHead(200, { ...imageHeaders(found.mime), 'content-length': bytes.length });
      res.end(bytes);
      return undefined;
    })

    // sessions
    .get('/api/sessions/:id/chat', ({ params }) => sessions.chat(params.id))
    .get('/api/sessions/:id/background/:commandId', ({ params }) => sessions.backgroundOutput(params.id!, params.commandId!))
    .post('/api/sessions/:id/background/:commandId/stop', async ({ params }) => ({ command: await sessions.stopBackground(params.id!, params.commandId!) }))
    .get('/api/sessions/:id/plan', ({ params }) => sessions.planOf(params.id!))
    .get('/api/sessions/:id/tools', ({ params }) => ({ tools: sessions.toolNames(params.id) }))
    .get('/api/sessions/:id/skills', ({ params }) => sessions.skills(params.id))
    .get('/api/sessions/:id/usage', ({ params }) => sessions.usage(params.id))
    .get('/api/sessions/:id/file', ({ params, url }) => sessions.readSessionFile(params.id, url.searchParams.get('path') ?? ''))
    .get('/api/sessions/:id/linked-file', ({ params, url }) => {
      const found = sessions.readLinkedFile(params.id!, url.searchParams.get('path') ?? '');
      if (!found) throw new HttpError(404, 'file not found');
      return found;
    })
    .get('/api/sessions/:id/artifacts', ({ params }) => ({ artifacts: sessions.artifactsOf(params.id!) }))
    // A link a session wrote to a file that is not in its folder (a Copilot session's `files/...`): kept as an artifact.
    .post('/api/sessions/:id/artifacts/recover', ({ params, body }) => {
      const input = jsonBody<{ path?: unknown }>(body);
      const artifact = sessions.recoverArtifact(params.id!, String(input.path ?? ''));
      if (!artifact) throw new HttpError(404, `${String(input.path ?? '')} is not in the session's folder, and the session did not keep it anywhere else.`);
      return { artifact };
    })

    // A read-only, signed URL of one artifact version, for an <img> or the sandboxed iframe of an HTML artifact.
    // HTML and SVG answer with a CSP sandbox, so they run in an opaque origin that cannot call this engine directly;
    // HTML pages get the window.howlness postMessage bridge script injected unless ?raw=1 is requested.
    .open('GET', '/preview/artifacts/:scopeId/:artifactId/:signature/:name', ({ params, url, res }) => {
      const found = artifacts.preview(params.scopeId!, params.artifactId!, params.signature!);
      if (!found) throw new HttpError(404, 'This preview link is no longer valid.');
      let body = found.data;
      if (found.artifact.kind === 'html') {
        body = Buffer.from(inlineHtmlImages(body.toString('utf8'), (kind, id) => {
          if (kind === 'image') {
            const item = attachments.get(id);
            return item ? { mime: item.mime, data: fs.readFileSync(item.file) } : null;
          }
          try {
            const other = artifacts.bytes(params.scopeId!, id);
            return { mime: other.artifact.mime, data: other.data };
          } catch {
            return null;
          }
        }), 'utf8');
        if (url.searchParams.get('canvas') === '1') body = injectCanvasSdk(body, found.artifact);
      }
      res.writeHead(200, { ...previewHeaders(found.artifact, false), 'content-length': body.length });
      res.end(body);
      return undefined;
    })
    .open('GET', '/howlness-canvas.js', ({ res }) => {
      const script = Buffer.from(buildCanvasSdkScript(), 'utf8');
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'access-control-allow-origin': '*',
        'cache-control': 'no-store',
        'content-length': script.length,
      });
      res.end(script);
      return undefined;
    })
    // Copilot CLI sessions reach the artifact tools here (MCP, Streamable HTTP), each with its own token.
    .open('POST', '/mcp/:sessionId', async ({ params, req, res, body }) => {
      const header = String(req.headers.authorization ?? '');
      const token = header.startsWith('Bearer ') ? header.slice(7) : '';
      if (!sessions.hasSession(params.sessionId!) || !artifacts.checkSessionToken(params.sessionId!, token)) throw new HttpError(401, 'unauthorized');
      // A call that waits (task) ends when the CLI drops the request, e.g. after its turn was cancelled.
      const dropped = new AbortController();
      res.once('close', () => { if (!res.writableEnded) dropped.abort(); });
      const answer = await handleMcp(body, sessions.copilotMcpTools(params.sessionId!), dropped.signal);
      if (!answer) {
        res.writeHead(202).end();
        return undefined;
      }
      return answer;
    })
    .open('GET', '/mcp/:sessionId', ({ res }) => {
      res.writeHead(405, { allow: 'POST' }).end();
      return undefined;
    })
    .open('DELETE', '/mcp/:sessionId', ({ res }) => {
      res.writeHead(405, { allow: 'POST' }).end();
      return undefined;
    })
    .post('/api/sessions/:id/message', async ({ params, body }) => {
      const input = jsonBody<{
        text: string; attachments?: AttachmentRef[]; quotes?: unknown;
        /** queue (default while working), now (interrupt the turn), steer (join it) */
        mode?: 'queue' | 'now' | 'steer' | 'interrupt';
        /** The page's own id for this prompt, echoed on the queued item or timeline item that replaces its optimistic row. */
        clientId?: string;
      }>(body);
      const quotes = readQuotes(input.quotes);
      if (!quotes) throw new HttpError(400, 'invalid quotes');
      const result = await sessions.message(params.id, input.text ?? '', input.attachments ?? [], {
        mode: input.mode,
        quotes,
        clientId: typeof input.clientId === 'string' ? input.clientId.trim().slice(0, 100) || undefined : undefined,
      });
      return { ok: true, queued: result.queued, item: result.item ?? null };
    })
    // the message queue: one message sent now, one edited, one removed, the order
    .post('/api/sessions/:id/queue/:itemId/send', async ({ params }) => {
      await sessions.sendQueuedNow(params.id, params.itemId);
      return { ok: true };
    })
    // Steer: the queued message joins the running turn without stopping it (PI sessions only).
    .post('/api/sessions/:id/queue/:itemId/steer', async ({ params }) => {
      await sessions.steerQueued(params.id, params.itemId);
      return { ok: true };
    })
    .put('/api/sessions/:id/queue/:itemId', ({ params, body }) => ({
      queue: sessions.editQueued(params.id, params.itemId, jsonBody<{ text: string }>(body).text),
    }))
    .delete('/api/sessions/:id/queue/:itemId', ({ params }) => ({
      queue: sessions.removeQueued(params.id, params.itemId),
    }))
    .post('/api/sessions/:id/queue/order', ({ params, body }) => ({
      queue: sessions.reorderQueue(params.id, jsonBody<{ ids: string[] }>(body).ids),
    }))
    .post('/api/sessions/:id/rewind', async ({ params, body }) => {
      const input = jsonBody<{ itemId?: unknown }>(body);
      return sessions.rewind(params.id!, String(input.itemId ?? ''));
    })
    .post('/api/sessions/:id/compact', async ({ params }) => sessions.compact(params.id!))
    .post('/api/sessions/:id/retry', async ({ params }) => {
      await sessions.retry(params.id);
      return { ok: true };
    })
    .delete('/api/sessions/:id/timeline/:itemId', ({ params }) => ({
      removed: sessions.removeTimelineItem(params.id, params.itemId),
    }))
    // "Continue on another backend/model": a new session, started on a hand-off summary of this one.
    .post('/api/sessions/:id/handoff', async ({ params, body }) => {
      const input = jsonBody<HandoffRequest>(body);
      return sessions.handoff(params.id, { backend: input.backend, model: input.model ?? null });
    })
    // "Switch this session to another backend": the same session, moved in place on the other backend.
    .post('/api/sessions/:id/backend', async ({ params, body }) => {
      const input = jsonBody<BackendSwitchRequest>(body);
      return sessions.switchBackend(params.id, { backend: input.backend, model: input.model ?? null });
    })
    .post('/api/sessions/:id/steer', async ({ params, body }) => {
      const input = jsonBody<{ text: string }>(body);
      await sessions.steer(params.id, input.text ?? '');
      return { ok: true };
    })
    // Stops a running orchestration pattern run (`run_approach`): aborts its participant children and keeps what they had.
    .post('/api/sessions/:id/approach-runs/:runId/stop', ({ params }) => {
      if (!sessions.stopApproachRun(params.id!, params.runId!)) throw new HttpError(404, 'no running approach run with that id');
      return { ok: true };
    })
    // Stops a running parallel checks run (`run_checks`, ADR-0090): its checks stop, the report keeps what came back.
    .post('/api/sessions/:id/check-runs/:runId/stop', ({ params }) => {
      if (!sessions.stopCheckRun(params.id!, params.runId!)) throw new HttpError(404, 'no running checks run with that id');
      return { ok: true };
    })
    // The combined report of a checks run, for the hand-off to a persona session.
    .get('/api/sessions/:id/check-runs/:runId/report', ({ params }) => sessions.checkRunReport(params.id!, params.runId!))
    .post('/api/sessions/:id/abort', async ({ params }) => {
      await sessions.abort(params.id);
      return { ok: true };
    })
    .post('/api/sessions/:id/answer', async ({ params, body }) => {
      const input = jsonBody<{ questionId: string; answer?: string; attachments?: AttachmentRef[] }>(body);
      await sessions.answer(params.id, input.questionId, input.answer ?? '', input.attachments ?? []);
      return { ok: true };
    })
    .post('/api/sessions/:id/questions/answers', async ({ params, body }) => {
      const input = jsonBody<{ answers?: QuestionAnswer[]; submit?: boolean }>(body);
      await sessions.answerBatch(params.id, input.answers ?? [], { submit: input.submit === true });
      return { ok: true };
    })
    // The secret card: values typed by the user go straight into the workspace's SecretStore;
    // only the names are echoed back and kept (the request body is never logged).
    .post('/api/sessions/:id/secrets/answer', async ({ params, body }) => {
      const input = jsonBody<{ requestId?: string; values?: Array<{ name?: string; value?: string }> }>(body);
      const values = (Array.isArray(input.values) ? input.values : [])
        .filter((item): item is { name?: string; value?: string } => !!item && typeof item === 'object')
        .map((item) => ({ name: String(item.name ?? ''), value: String(item.value ?? '') }));
      await sessions.answerSecrets(params.id, String(input.requestId ?? ''), values);
      return { ok: true };
    })
    .post('/api/sessions/:id/approval', ({ params, body }) => {
      const input = jsonBody<{ approvalId: string; decision: ApprovalDecision }>(body);
      sessions.decide(params.id, input.approvalId, input.decision);
      return { ok: true };
    })
    .post('/api/sessions/:id/config', async ({ params, body }) => sessions.configure(params.id, jsonBody(body)))
    .post('/api/sessions/:id/rename', async ({ params, body }) => {
      await sessions.rename(params.id, jsonBody<{ title: string }>(body).title, { byUser: true });
      return { ok: true };
    })
    .post('/api/sessions/:id/archive', async ({ params, body }) => {
      await sessions.archive(params.id, jsonBody<{ archived: boolean }>(body).archived !== false, { why: 'user' });
      return { ok: true };
    })
    .delete('/api/sessions/:id', async ({ params }) => {
      await sessions.remove(params.id);
      return { ok: true };
    })
    // "Clear… > Delete history": removes an ordinary session. A lead (a Workspace Master or a Change Master) is never
    // deleted (ADR-0023): its history is cleared in place and the same session stays in the rail.
    .post('/api/sessions/:id/clear-history', async ({ params }) => ({ session: await sessions.clearHistory(params.id) }))

    // The side chat of a session (ADR-0058): a read-only copy to ask a quick question in, out of every list.
    .post('/api/sessions/:id/side-chat', async ({ params, body }) => ({ session: await sessions.startSideChat(params.id, jsonBody<SideChatRequest>(body ?? {})) }))
    .post('/api/sessions/:id/side-chat/keep', async ({ params }) => ({ session: await sessions.keepSideChat(params.id) }))

    // "Move to shared server" and "Duplicate to local": a session's visible history travels as a bundle with its
    // attachments, and the source stays as it was.
    .get('/api/sessions/:id/export', ({ params }) => sessions.exportSession(params.id))
    .post('/api/sessions/import', async ({ body }) => {
      const input = jsonBody<{ bundle?: SessionBundle; attachments?: AttachmentRef[]; scopeId?: string }>(body);
      const scope = input.scopeId ? scopes.get(input.scopeId) : scopes.scratch();
      if (!scope) throw new HttpError(404, 'scope not found');
      const session = await sessions.importSession({ scope, bundle: input.bundle as SessionBundle, attachments: Array.isArray(input.attachments) ? input.attachments : [] });
      return { session } satisfies SessionImportResult;
    })
    // After the copy lives on the shared server, the local session stays as a row that opens it.
    .post('/api/sessions/:id/shared', async ({ params, body }) => {
      const input = jsonBody<{ sharedId?: string }>(body);
      return { session: await sessions.linkSharedSession(params.id, String(input.sharedId ?? '')) };
    })

    // attachments
    // `?session=<id>` numbers the upload in that session (#1, #2, …) so the page can put its token in the prompt.
    .post('/api/attachments', ({ req, raw, url }) => {
      const name = decodeURIComponent(String(req.headers['x-filename'] ?? 'file'));
      const mime = String(req.headers['content-type'] ?? 'application/octet-stream');
      const ref = attachments.add({ name, mime, bytes: raw });
      const session = url.searchParams.get('session');
      return session ? sessions.numberAttachments(session, [ref]).attachments[0]! : ref;
    })
    // Inline references (⟦kind:id⟧ in a prompt): what the menu offers for a query, and what a reference points at now.
    .get('/api/refs/suggest', async ({ url }) => {
      const scope = url.searchParams.get('scope') ?? '';
      const groups = (url.searchParams.get('groups') ?? '').split(',').map((item) => item.trim()).filter((item): item is RefGroupId => REF_GROUPS.some((group) => group.id === item));
      // `att=<kind>:<number>:<name>` per attachment the composer holds but has not sent: the page knows them.
      const attachments = parseDraftAttachments(url.searchParams.getAll('att'));
      return { candidates: await sessions.suggestRefs(scope, url.searchParams.get('session') || null, url.searchParams.get('q') ?? '', { groups: groups.length ? groups : undefined, attachments }) };
    })
    .get('/api/refs/jira', async ({ url }) => {
      try {
        return await jiraRefs.get(url.searchParams.get('key') ?? '');
      } catch (error) {
        throw new HttpError(404, error instanceof Error ? error.message : String(error));
      }
    })
    .post('/api/refs/resolve', async ({ body }) => {
      const input = jsonBody<{ scope?: string; session?: string | null; refs?: PromptRef[] }>(body);
      const refs = (Array.isArray(input.refs) ? input.refs : []).filter((ref): ref is PromptRef => !!ref && isRefKind(ref.kind) && typeof ref.id === 'string' && ref.id.length > 0);
      return { refs: await sessions.resolveRefs(input.scope ?? '', input.session ?? null, refs) };
    })
    .get('/api/attachments/:id/raw', ({ params, res }) => {
      const item = attachments.get(params.id);
      if (!item) throw new HttpError(404, 'attachment not found');
      const bytes = fs.readFileSync(item.file);
      // The type is the uploader's claim, so only images are shown inline; anything else downloads, and nothing is sniffed.
      const inline = /^image\/(png|jpe?g|gif|webp|avif|bmp)$/i.test(item.mime);
      res.writeHead(200, {
        'content-type': inline ? item.mime : 'application/octet-stream',
        'content-length': bytes.length,
        'cache-control': 'private, max-age=300',
        'x-content-type-options': 'nosniff',
        ...(inline ? {} : { 'content-disposition': 'attachment' }),
      });
      res.end(bytes);
      return undefined;
    })

    // reviews
    .get('/api/reviews', () => {
      const costs = reviewCosts.all().reviews;
      return reviews.list().map((review) => ({ ...review, cost: costs.get(review.id) ?? null }));
    })
    .post('/api/reviews', async ({ body }) => {
      const input = jsonBody<{ url?: string; host?: string; repo?: string; number?: number }>(body);
      return reviews.add(input);
    })
    .post('/api/reviews/jira', async ({ body }) => {
      const input = jsonBody<{ jira?: string }>(body);
      return reviews.addByJira(String(input.jira ?? ''));
    })
    .delete('/api/reviews/:id', ({ params }) => {
      reviews.remove(params.id);
      reviewCosts.forget(params.id);
      return { ok: true };
    })
    // Review all with AI (ADR-0065): every open pull request of one Jira item, then one comparison.
    .get('/api/review-groups', () => reviewGroups.list())
    .post('/api/review-groups', async ({ body }) => {
      const input = jsonBody<{ key?: string; kind?: 'single' | 'complex'; configuration?: import('@howlness/protocol').ReviewConfiguration; withoutCriteria?: boolean; refreshCriteria?: boolean }>(body);
      return reviewGroups.start(String(input.key ?? ''), input);
    })
    .post('/api/review-groups/:id/stop', async ({ params }) => reviewGroups.stop(params.id))
    .post('/api/review-groups/:id/resume', ({ params }) => reviewGroups.resume(params.id))
    .delete('/api/review-groups/:id', ({ params }) => {
      reviewGroups.remove(params.id);
      return { ok: true };
    })
    .get('/api/reviews/:id/diff', async ({ params }) => ({ files: await reviews.diff(params.id) }))
    .get('/api/reviews/:id/file', async ({ params, url }) => reviews.file(params.id, url.searchParams.get('path') ?? ''))
    .post('/api/reviews/:id/viewed', ({ params, body }) => reviews.setViewed(params.id, jsonBody(body)))
    .post('/api/reviews/:id/dismissed', ({ params, body }) => reviews.setDismissed(params.id, jsonBody(body)))
    .post('/api/reviews/:id/chat', async ({ params, body }) => reviews.chat(params.id, jsonBody(body)))
    .get('/api/reviews/:id/comments', async ({ params }) => ({ comments: await reviews.comments(params.id) }))
    .post('/api/reviews/:id/open', async ({ params, body }) => {
      const input = jsonBody<{ target: 'folder' | 'vscode'; file?: string; line?: number | null; sha?: string | null }>(body);
      return reviews.openCode(params.id, input.target, input.file, input.line, input.sha);
    })
    .post('/api/reviews/:id/runs', async ({ params, body }) => {
      const input = jsonBody<{ kind?: 'single' | 'complex'; focus?: FocusInput; configuration?: import('@howlness/protocol').ReviewConfiguration; withoutCriteria?: boolean; refreshCriteria?: boolean }>(body);
      return reviews.start(params.id, input.kind ?? 'single', input.focus, input.configuration, { withoutCriteria: input.withoutCriteria === true, refreshCriteria: input.refreshCriteria === true });
    })
    .get('/api/reviews/:id/runs/:runId/findings', ({ params }) => reviews.findings(params.id, params.runId))
    .post('/api/reviews/:id/runs/:runId/stop', async ({ params }) => reviews.stop(params.id, params.runId))
    .post('/api/reviews/:id/runs/:runId/resume', ({ params }) => reviews.resume(params.id, params.runId))
    .delete('/api/reviews/:id/runs/:runId', ({ params }) => {
      reviews.discard(params.id, params.runId);
      return { ok: true };
    })
    .get('/api/reviews/:id/head', async ({ params }) => reviews.headCheck(params.id))
    .get('/api/reviews/:id/freshness', async ({ params }) => reviews.freshness(params.id))
    .post('/api/reviews/:id/comment', async ({ params, body }) => reviews.postComment(params.id, jsonBody(body)))
    .get('/api/reviews/:id/threads', async ({ params }) => reviews.threads(params.id))
    .post('/api/reviews/:id/addressed', ({ params, body }) => reviews.mark(params.id, jsonBody(body)))
    .post('/api/reviews/:id/checks', async ({ params, body }) => reviews.checkAddressed(params.id, jsonBody(body)))
    .get('/api/reviews/:id/drafts', ({ params }) => reviews.drafts(params.id))
    .post('/api/reviews/:id/drafts', ({ params, body }) => reviews.addDraft(params.id, jsonBody(body)))
    .post('/api/reviews/:id/drafts/:draftId', ({ params, body }) => reviews.updateDraft(params.id, params.draftId, jsonBody<{ body: string }>(body).body))
    .delete('/api/reviews/:id/drafts/:draftId', ({ params }) => reviews.removeDraft(params.id, params.draftId))
    .post('/api/reviews/:id/save-draft', async ({ params, body }) => {
      const input = jsonBody<{ body: string; force?: boolean }>(body);
      return reviews.saveDraft(params.id, input.body, input.force);
    })
    .post('/api/reviews/:id/submit', async ({ params, body }) => reviews.submit(params.id, jsonBody(body)))
    .post('/api/reviews/:id/reply', async ({ params, body }) => {
      const input = jsonBody<{ commentId: number; body: string }>(body);
      await reviews.reply(params.id, input.commentId, input.body);
      return { ok: true };
    });

  registerSourceControl(server, {
    scopes, sessions, hosts, reviews,
    commentsChanged: (scopeId) => {
      const scope = scopes.get(scopeId);
      if (scope?.openspec) hub.publish({ type: 'openspec.changed', sessionId: '', scopeId, change: null, openspec: scope.openspec });
    },
  });
  registerWorkspaceEnvRoutes(server, { scopes, envs, runs });

  const openspec = registerOpenSpec(server, {
    scopes,
    hub,
    settings,
    sessions,
    memory,
    envs,
    headless: HEADLESS,
    prFor: (host, repo, branch) => hosts.prFor(host, repo, branch),
    prComments: prCommentsService({ hosts, sessions, reviews }),
    prChecks: (host, repo, number) => hosts.prChecks(host, repo, number),
    requiredApprovals: (host, repo, base) => hosts.requiredApprovals(host, repo, base),
    workflows: (host, repo, ref) => hosts.workflows(host, repo, ref),
    deployWorkflow: (host, repo, workflow, ref, inputs) => hosts.deployWorkflow(host, repo, workflow, ref, inputs),
    deployRun: (host, repo, runId) => hosts.deployRun(host, repo, runId),
    prStanding: (host, repo, number, fresh) => hosts.prStanding(host, repo, number, fresh),
    openPrs: (host, repo) => hosts.openPrs(host, repo),
  });
  changeFileRoot = openspec.fileRoot;

  // Agentic hooks: the user's ~/.howlness/customize/agentic-hooks, run at the triggers sessions fire.
  const hooks = HEADLESS ? undefined : registerHooks(server, { hub, sessions, scopes, memory });

  const listener = headless ? headless.server(hub, sessions, scopes, attachments, settings, models) : server;
  const port = await listener.listen(Number(process.env.HOWLNESS_PORT ?? 8787),
    HEADLESS ? process.env.HOWLNESS_HEADLESS_BIND : undefined);
  if (!HEADLESS) engineUrl = `http://127.0.0.1:${port}`;
  stage('listen');
  // Repos whose clone is missing (a failed or interrupted one, a restored backup) are cloned again, two at a time.
  if (!HEADLESS) void scopes.prepareAll();
  // The desktop shell reads this line to learn the port before it shows the window.
  if (HEADLESS) console.log(`HOWLNESS_HEADLESS_READY ${JSON.stringify({ port, version: VERSION })}`);
  else console.log(`HOWLNESS_READY ${JSON.stringify({ port, token, dataDir: paths.root(), version: VERSION, node: process.version })}`);
  // Load the PI runtime after the shell can already reach us: a session or a
  // model request that needs it awaits `whenReady()` instead of a slow boot.
  // The delay lets the UI's first state/chat requests through before the SDK's
  // synchronous module evaluation blocks the event loop for a few seconds.
  const bootModels = async () => {
    // The Copilot-only install does not have the PI packages: there is no model runtime to start.
    if (COPILOT_ONLY) return;
    await models.init();
    stage('models');
    // Catalog refresh (OpenRouter pricing/models) never blocks startup.
    await models.warmCatalog();
  };
  // Tests widen the window in which an existing session is opened before the runtime is up with this override.
  const modelsDelay = Number(process.env.HOWLNESS_MODELS_BOOT_DELAY_MS);
  const bootModelsAfter = Number.isFinite(modelsDelay) && modelsDelay >= 0 ? modelsDelay : 1500;
  setTimeout(() => void bootModels().catch((error) => console.error('[engine] models failed', error)), bootModelsAfter).unref?.();

  // The capability line a session starts with needs to know which GitHub accounts exist, and it is built while a
  // turn starts: detect them once here rather than spawning `gh` per session. Sessions started before this finishes
  // (a second at worst) name the stored accounts only.
  void detectTools(settings.get().cliTools).catch((error) => console.error('[cli-tools] detection failed', error));

  // A Copilot-backed install needs its CLI status before the Settings screen can
  // say whether it is ready; probe after the engine is reachable, never before.
  if (!HEADLESS && settings.get().backend === 'copilot') {
    setTimeout(() => void copilot.status().catch((error) => console.error('[copilot] probe failed', error)), 500).unref?.();
  }

  const shutdown = async () => {
    // Before the sessions go: a review whose sessions end now must read as interrupted, not finished.
    reviews.close();
    reviewGroups.close();
    tracker.dispose();
    hooks?.close();
    terminals.dispose();
    await sessions.dispose();
    await copilot.dispose();
    await models.close();
    await listener.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
  process.on('uncaughtException', (error) => console.error('[engine] uncaught', error));
  process.on('unhandledRejection', (error) => console.error('[engine] unhandled', error));
}

/** A Copilot file changed: every list that shows it is read again. */
function editedCopilotFile<T>(result: T): T {
  invalidateSkills();
  invalidateAgents();
  invalidateCopilotCli();
  return result;
}

function installInput(body: AssetInstallRequest): { url: string; target: 'user' | 'project'; cwd: string; overwrite: boolean } {
  if (!body?.url?.trim()) throw new HttpError(400, 'a GitHub link is required');
  return {
    url: body.url.trim(),
    target: body.target === 'project' ? 'project' : 'user',
    cwd: body.cwd ?? '',
    overwrite: body.overwrite === true,
  };
}

void main().catch((error) => {
  console.error('[engine] failed to start:', error);
  process.exit(1);
});
