import { canonicalStageName } from '@howlness/protocol';
import type { ChangeLog, PullRequest, Scope } from '@howlness/protocol';
import type { ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import type { SettingsStore } from '../../config.js';
import type { SessionHost } from '../../sessions.js';
import { askCardsAllowed } from '../../session-mode.js';
import type { EventHub } from '../../ws.js';
import type { PrCommentsService } from '../../source-control.js';
import { OpenSpecCli } from './cli.js';
import { OpenSpecDetector } from './detect.js';
import { openspecScopeHooks, warmDetection } from './scopeHooks.js';
import { changeDetail, findChange } from './changes.js';
import { registerEnvRoutes, type EnvSummaries } from './env-routes.js';
import { ClusterLinks } from './cluster-links.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { LocalEnvs, MANIFEST, readManifest } from '../../env/localenv.js';
import { RemovedCosts } from './cost.js';
import { buildChangeLog, OpenSpecLog } from './log.js';
import { OpenSpecVersionService } from './versions.js';
import { changeDigest } from './digest.js';
import { DONT_ASK_THE_USER, envGuidance, openspecGuidance, openspecStoreNote, changeMasterInstruction, workspaceMasterInstruction, type ChangePlace } from './prompt.js';
import { leadRole } from '../../coordination.js';
import { listMcpServers } from '../../mcp.js';
import { JIRA_SERVER_NAME } from '../../mcp-jira.js';
import { registerRepoRoutes } from './repo-routes.js';
import { registerFileRefsRoute } from './file-refs.js';
import { RelatedPrTracker } from './related-prs.js';
import { registerRelatedPrRoutes } from './related-pr-routes.js';
import type { PrStanding } from '../../github.js';
import { ChangeHomes } from './homes.js';
import { gatherReport, registerReportRoute } from './report-gather.js';
import { changeNextSteps, registerNextStepsRoute, type NextStepSources } from './next-steps-gather.js';
import { repoTargetKey, TargetRepos } from './repos.js';
import { repoOfEdit } from './auto-link.js';
import { registerRoutes } from './routes.js';
import { ENV_RUNBOOK_STAGE } from './env-stage.js';
import { StageRunner } from './runner.js';
import { stageNeedsRepos } from './stages.js';
import { callPaths, WRITE_PATH_TOOLS } from '../../policy.js';
import { paths } from '../../paths.js';
import { readSchema } from './schema.js';
import { OpenSpecState } from './state.js';
import { openspecBridge, reportContribution, TurnTracker } from './tools.js';
import type { ScopeMemory } from '../../memory.js';
import { registerParityRoutes } from './parityRoutes.js';

const SESSION_EVENT_DEBOUNCE_MS = 250;

/** The tools that write a file, on both backends. */
const EDIT_TOOLS = new Set([...WRITE_PATH_TOOLS, 'create', 'str_replace', 'str_replace_editor', 'multi_edit']);

type FeatureSessions = Pick<
  SessionHost,
  'create' | 'summaries' | 'summary' | 'record' | 'openAsks' | 'chat' | 'message' | 'archive' | 'rebindChange' | 'configure' | 'addPromptContributor' | 'addWritableDirs' | 'addToolHostContributor' | 'addReportContributor' | 'addRemoveListener' | 'hasLinkedFile' | 'setCheckProvider'
>;

/**
 * The OpenSpec feature. Core code never imports anything from this folder
 * except this one call from main.ts; it reaches the core only through
 * generic hooks (`ScopeStore.use`, the router, the event hub's `subscribe`,
 * `SessionHost.addPromptContributor`, `SessionHost.addToolHostContributor`
 * and the session's optional `openspec` tag).
 */
export function registerOpenSpec(
  server: ApiServer,
  deps: {
    scopes: ScopeStore;
    hub: EventHub;
    settings: SettingsStore;
    sessions: FeatureSessions;
    /** The pull request of a branch (`GitHubHosts.prFor`): PR chips of changes and their repos. */
    prFor?: (host: string, repo: string, branch: string) => Promise<PullRequest | null>;
    /** The Source control tab's PR-comment reading and triage, for the change's pull requests (Phase 5.5). */
    prComments?: PrCommentsService;
    /** The checks of a pull request by name (`GitHubHosts.prChecks`): which CI check fails, for the change report. */
    prChecks?: (host: string, repo: string, number: number) => Promise<Array<{ name: string; state: string; notStarted?: string }>>;
    /** The approving reviews a base branch requires (`GitHubHosts.requiredApprovals`), for the change report. */
    requiredApprovals?: (host: string, repo: string, base: string) => Promise<{ count: number | null; readable: boolean }>;
    /** The dispatches of a repo on a branch (workflows with `workflow_dispatch`), and one manual deploy run's start and status. */
    workflows?: (host: string, repo: string, ref: string) => Promise<import('@howlness/protocol').DeployWorkflow[]>;
    deployWorkflow?: (host: string, repo: string, workflow: string, ref: string, inputs: Record<string, string>) => Promise<{ runId: number | null; url: string | null }>;
    deployRun?: (host: string, repo: string, runId: number) => Promise<import('@howlness/protocol').DeployRun>;
    /** One pull request's standing (`GitHubHosts.prStanding`), for the sidebar's related pull requests. */
    prStanding?: (host: string, repo: string, number: number, fresh?: boolean) => Promise<PrStanding>;
    /** The open pull requests of a repo (`GitHubHosts.openPrs`), to pick a related one from. */
    openPrs?: (host: string, repo: string) => Promise<PullRequest[]>;
    /** Every scope's agent memory, read by the `/openspec/memory` alias routes (5.1). */
    memory: ScopeMemory;
    /** Headless sessions have no ask_user tool: prompts ask in the reply instead. */
    headless?: boolean;
    /** The one environment store of the engine: shared with the workspace runs, which use the same code. */
    envs?: LocalEnvs;
  },
): { dispose: () => void; runner: StageRunner; state: OpenSpecState; log: OpenSpecLog; repos: TargetRepos; envs: LocalEnvs; fileRoot: (scope: Scope, file: string) => string } {
  const cli = new OpenSpecCli({ configured: () => deps.settings.get().openspec?.cliPath ?? null });
  const publish = (scopeId: string, change: string | null) => {
    const scope = deps.scopes.get(scopeId);
    deps.hub.publish({ type: 'openspec.changed', sessionId: '', scopeId, change, openspec: scope?.openspec ?? null });
  };
  // Each change's own checkout of the specs repo (ADR-0074), found by its place on disk.
  const homes = new ChangeHomes((scope, slug) => deps.scopes.worktreePath(scope as Scope, slug));
  const detector = new OpenSpecDetector({ onChange: publish, cli: () => cli.cached, homes });
  const state = new OpenSpecState({ settings: deps.settings });
  const log = new OpenSpecLog();
  const versions = new OpenSpecVersionService(cli);
  // A store's code repos (the explicit workspace setup) and each change's picks, through the core's own scope machinery.
  const repos = new TargetRepos({
    scopes: () => deps.scopes.list(),
    scope: (id) => deps.scopes.get(id),
    addScope: (target) => (target.kind === 'repo'
      ? deps.scopes.add({ kind: 'repo', host: target.host, repo: target.repo, background: true })
      : deps.scopes.add({ kind: 'folder', path: target.path, background: true })),
    worktreePath: (scope, slug) => deps.scopes.worktreePath(scope, slug),
    ensureCwd: (scope) => deps.scopes.ensureCwd(scope),
    prFor: deps.prFor,
    settings: state,
    linkedAt: (scopeId, change) => clusterLinks.lastLinkedAt(scopeId, change),
  });
  const removedCosts = new RemovedCosts();
  const runner = new StageRunner({
    sessions: deps.sessions,
    archive: (id, archived, why) => { deps.sessions.archive(id, archived, { system: true, ...(why ? { why } : {}) }); },
    rebind: (scopeId, from, to) => deps.sessions.rebindChange(scopeId, from, to),
    configure: (id, patch) => deps.sessions.configure(id, patch),
    state,
    settings: deps.settings,
    repos,
    homes,
    removedCosts,
    headless: deps.headless,
  });
  // `run_checks` in a session of a change (or naming one) runs that change's check stages and writes the report into its
  // review folder (ADR-0090); any other session gets the built-in checks.
  deps.sessions.setCheckProvider({
    prepare: async (session, input) => {
      const scope = deps.scopes.get(session.scopeId);
      const change = input.change ?? session.openspec?.change ?? null;
      if (!scope?.openspec || !change) return null;
      const root = detector.changeRoot(scope, change);
      if (!root) return input.change ? { error: `no OpenSpec change named ${change} in this workspace` } : null;
      return runner.prepareChecks(scope, root, readSchema(root), change, input, session.id, (name) => publish(scope.id, name));
    },
  });
  /** The questions, decisions and corrections of a change. */
  const changeLog = async (scope: Scope, root: string, change: unknown): Promise<ChangeLog> => {
    root = detector.changeRoot(scope, change) ?? root;
    const files = await changeDetail(root, readSchema(root), change);
    const entries = log.entries(scope.id, files.name);
    return buildChangeLog({
      change: files.name,
      sessions: runner.changeSessions(scope.id, files.name),
      questionsOf: (id) => deps.sessions.chat(id).questions,
      decisions: entries.decisions,
      corrections: entries.corrections,
      stages: state.stages(scope.id),
      currentStep: files.stepIndex,
    });
  };
  const turns = new TurnTracker();
  const reportSources = {
    runner, repos, prComments: deps.prComments, prChecks: deps.prChecks,
    requiredApprovals: deps.requiredApprovals, prStanding: deps.prStanding,
  };
  // The engine's one environment store and the cluster links: the next steps read when a change's K8s links were last set.
  const envs = deps.envs ?? new LocalEnvs();
  const clusterLinks = new ClusterLinks({ settings: () => deps.settings.get().cliTools });
  /** Where the next steps read the change's report, repos and K8s links from. */
  const nextSources: NextStepSources = {
    runner,
    report: (scope, root, change) => gatherReport(reportSources, scope, root, change),
    repos,
    clusterLinks,
  };
  const related = new RelatedPrTracker({
    state,
    sources: {
      standing: deps.prStanding ?? (() => Promise.reject(new Error('GitHub is not available'))),
      requiredApprovals: deps.requiredApprovals,
    },
  });
  /** The change environments as text for agents; set when the routes are registered below. */
  let envSummaries: EnvSummaries | null = null;

  deps.scopes.use({
    ...openspecScopeHooks({
      detector,
      scopes: deps.scopes,
      publish: (scopeId) => publish(scopeId, null),
      // The CLI is probed once, in the background, the first time a root is seen.
      onRoot: () => { if (!cli.cached) void cli.info(); },
    }),
    removed: (id) => {
      detector.remove(id);
      state.remove(id);
      log.remove(id);
      removedCosts.remove(id);
    },
  });

  // Warm the detection (and its watchers) off the boot path, so the first workspace page does not pay for it.
  setTimeout(() => warmDetection(deps.scopes, detector), 0).unref?.();

  // A deleted or cleared session's cost stays in its change's total (the legacy tool kept the credits of removed sessions).
  const dropRemoveListener = deps.sessions.addRemoveListener((removed, all) => {
    const change = removedCosts.add(removed.scopeId, removed, all);
    if (change) publish(removed.scopeId, change);
  });

  // The Change Master and the Workspace Master each get their instruction; other tagged sessions
  // hear about their change; other sessions in a root get one line.
  const jiraConfigured = (): boolean => {
    try {
      return listMcpServers('').some((server) => server.name === JIRA_SERVER_NAME && server.enabled);
    } catch {
      return false;
    }
  };
  const askAllowed = (record: { mode?: string }): boolean => !deps.headless && askCardsAllowed(record.mode);
  /** Whether this scope's own OpenSpec root hosts the change: a cross-repo task's tag names another repo's change. */
  const hostsChange = (scope: Scope | null | undefined, change: string | null | undefined): boolean => {
    if (!scope?.openspec || !change) return false;
    const root = detector.changeRoot(scope, change);
    return !!root && !!findChange(root, change);
  };
  // A change's code worktrees are made for its sessions to work in: an edit there is as ordinary as one in their own folder.
  const dropWritableDirs = deps.sessions.addWritableDirs((record) => {
    if (!record.openspec) return [];
    const scope = deps.scopes.get(record.scopeId);
    if (!scope || !hostsChange(scope, record.openspec.change)) return [];
    const root = detector.changeRoot(scope, record.openspec.change);
    return [...repos.worktrees(record.scopeId, record.openspec.change), ...(root && root !== scope.openspec?.root ? [root] : [])];
  });
  const dropContributor = deps.sessions.addPromptContributor((context) => {
    const text = openspecPrompt(context);
    // A session another session started works for that session, and the user asked that lead, not this one.
    return text && context.record.launchedBy && !leadRole(context.record) ? `${text}\n\n${DONT_ASK_THE_USER}` : text;
  });
  const openspecPrompt = ({ record, scope }: Parameters<Parameters<typeof deps.sessions.addPromptContributor>[0]>[0]): string | null => {
    const info = scope?.openspec;
    if (!info) return null;
    const role = leadRole(record);
    // A change with its own checkout is worked on there: its sessions are told that root, not the workspace's folder.
    const root = (scope && record.openspec && detector.changeRoot(scope, record.openspec.change)) || info.root;
    const own: ChangePlace = { ...info, root, ...(root !== info.root ? { shared: info.root } : {}) };
    // The Copilot CLI reaches the same session tools over the engine's MCP endpoint.
    const tools = true;
    const viaMcp = record.backend === 'copilot';
    const ask = askAllowed(record);
    if (role === 'change master') {
      // Only tell it about Jira when this session asks for the server and the entry is on.
      const jira = (record.mcp ?? []).includes(JIRA_SERVER_NAME) && jiraConfigured();
      const archived = findChange(own.root, record.openspec!.change)?.archived === true;
      return changeMasterInstruction(own, record.openspec!.change, { tools, viaMcp, jira, archived, ask });
    }
    if (role === 'workspace-master') return workspaceMasterInstruction(info, { tools, viaMcp, ask });
    if (!record.openspec) return openspecStoreNote(info);
    // A task a Change Master started in a sibling repo carries its change for the rail, but the change lives in the
    // master's OpenSpec root: this scope uses its own store rules (if it is an OpenSpec root) and no change guidance.
    if (!hostsChange(scope, record.openspec.change)) return openspecStoreNote(info);
    const env = envSummaries?.snapshot(record.scopeId, record.openspec.change);
    return env ? `${openspecGuidance(own, record.openspec)}\n\n${envGuidance(env)}` : openspecGuidance(own, record.openspec);
  };

  // Every session in an OpenSpec root gets openspec_status and openspec_run_stage.
  const dropTools = deps.sessions.addToolHostContributor(({ record, scope, saveStatus }) => {
    if (!scope?.openspec) return null;
    const ownsChange = hostsChange(scope, record.openspec?.change);
    return {
      openspec: openspecBridge({
        saveStatus,
        runner,
        turns,
        scope: () => deps.scopes.get(record.scopeId),
        sessionId: record.id,
        change: ownsChange ? record.openspec!.change : null,
        stage: ownsChange && record.openspec?.stage ? canonicalStageName(record.openspec.stage) : null,
        lead: leadRole(record),
        stages: () => state.stages(record.scopeId),
        changes: (scope, root) => detector.listChanges(scope, root, readSchema(root)),
        asks: changeAsks,
        changeLog,
        env: (scopeId, change) => envSummaries?.summary(scopeId, change) ?? Promise.resolve(''),
        report: (scope, root, change) => gatherReport(reportSources, scope, root, change),
        repos,
        clusterLinks,
        related: { tracker: related, notify: (change) => publish(record.scopeId, change) },
        log: {
          log,
          questions: () => deps.sessions.chat(record.id).questions,
          stage: record.openspec?.stage ? canonicalStageName(record.openspec.stage) : null,
          notify: (change) => publish(record.scopeId, change),
        },
      }),
    };
  });

  // The folder's agent memory (5.1) is core (`../../memory.ts`): every scope has
  // one, so the prompt and tool contributors live in main.ts, not here.

  /**
   * The core tells a Workspace Master when a session it started or messaged ends
   * a turn (coordination.ts); for a tagged session the report names its stage
   * and change and carries the change's state.
   */
  const dropReports = deps.sessions.addReportContributor(async ({ child, coordinator }) => {
    const tag = child.openspec;
    if (!tag) return null;
    const scope = deps.scopes.get(child.scopeId);
    const root = scope && hostsChange(scope, tag.change) ? detector.changeRoot(scope, tag.change) : null;
    let digest = '';
    if (scope && root) {
      try {
        const schema = readSchema(root);
        const detail = await runner.detail(scope, root, schema, tag.change);
        const checks = await runner.checks(scope, root, schema, tag.change);
        const changeLogged = await changeLog(scope, root, tag.change).catch(() => null);
        const env = await envSummaries?.summary(scope.id, tag.change).catch(() => '');
        // What the finished stage left out of date, and what that calls for next, as the Change Master sees it.
        const steps = await changeNextSteps(nextSources, scope, root, tag.change, { detail, checks, event: tag.stage ? { kind: 'stage_finished', stage: tag.stage } : null }).catch(() => null);
        digest = changeDigest({
          detail, checks: checks.checks, code: checks.code, self: coordinator.id, log: changeLogged, env,
          invalidations: steps?.invalidations ?? null, reposRead: steps?.reposRead ?? false, candidates: steps?.candidates ?? null,
        });
      } catch {
        // The change was archived or removed meanwhile: the report still goes out.
      }
    }
    return reportContribution(child, digest);
  });

  // A tagged session that starts, stops or asks something changes its change's
  // activity and buttons: tell the tab, once per burst.
  /** A code stage edited a repo the change does not list yet: it becomes one of the change's repos (auto-link.ts). */
  const editing = new Map<string, string[]>();
  /** What waits for the user anywhere in a change: its sessions and the sub-agents they started. */
  const changeAsks = (scopeId: string, change: string): string[] => {
    const all = deps.sessions.summaries(scopeId).filter((session) => !session.archivedAt);
    const byId = new Map(all.map((session) => [session.id, session]));
    return all.flatMap((session) => {
      let owner: typeof session | undefined = session;
      for (let depth = 0; owner && !owner.openspec && owner.parentId && depth < 4; depth += 1) owner = byId.get(owner.parentId);
      if (owner?.openspec?.change !== change) return [];
      const who = `${owner.openspec.stage ?? 'the Change Master'}${owner === session ? '' : `'s sub-agent "${session.title}"`}`;
      return deps.sessions.openAsks(session.id).map((ask) => `${who} needs ${ask}`);
    });
  };
  const linkEdited = async (sessionId: string, files: string[]): Promise<void> => {
    let session = deps.sessions.record(sessionId);
    // A sub-agent edits for the stage session that started it.
    for (let depth = 0; session && !session.openspec && session.parentId && depth < 4; depth += 1) session = deps.sessions.record(session.parentId);
    const tag = session?.openspec;
    const scope = session ? deps.scopes.get(session.scopeId) : null;
    const stage = tag?.stage ? state.stages(session!.scopeId).find((item) => item.name === canonicalStageName(tag.stage!)) : null;
    if (!tag || !stage || !stageNeedsRepos(stage) || !scope?.openspec?.storeId) return;
    const root = detector.changeRoot(scope, tag.change);
    const entry = root ? findChange(root, tag.change) : null;
    if (!root || !entry || entry.archived) return;
    const cwd = deps.sessions.record(sessionId)?.cwd ?? root;
    const picked = repos.selected(scope, entry.name);
    const known = new Set(picked.map(repoTargetKey));
    // A clone of a picked `host/owner/name` (or a worktree of a picked folder) is that repo already, not a new one.
    const found = files.flatMap((file) => repoOfEdit(file, { cwd, store: root, scopes: deps.scopes.list(), dataDir: paths.root() }) ?? [])
      .filter((target) => !known.has(repoTargetKey(target)) && !picked.some((item) => repos.sameRepo(item, target)));
    if (!found.length) return;
    await repos.updateChange(scope, root, { name: entry.name, dir: path.join(root, ...entry.rel.split('/')) }, [...picked, ...found], 'agent');
    publish(scope.id, entry.name);
  };
  const seen = new Map<string, string>();
  const pending = new Map<string, { scopeId: string; change: string }>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    for (const { scopeId, change } of pending.values()) publish(scopeId, change);
    pending.clear();
  };
  const unsubscribe = deps.hub.subscribe((event) => {
    if (event.type === 'run.start') {
      turns.started(event.sessionId, event.runId);
      return;
    }
    if (event.type === 'tool.start') {
      const files = EDIT_TOOLS.has(event.name.toLowerCase()) ? callPaths((event.args ?? {}) as Record<string, unknown>) : [];
      if (files.length) editing.set(event.callId, files);
      return;
    }
    if (event.type === 'tool.end') {
      const files = editing.get(event.callId);
      editing.delete(event.callId);
      if (files && event.ok) void linkEdited(event.sessionId, files).catch((failure: unknown) => console.warn(`[openspec] an edited repo was not linked: ${failure instanceof Error ? failure.message : String(failure)}`));
      return;
    }
    if (event.type !== 'session.updated') return;
    const tag = event.session.openspec;
    if (event.session.archivedAt) turns.forget(event.session.id);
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
    repos,
    settings: deps.settings,
    onWrite: (scopeId) => detector.invalidate(scopeId),
    notify: publish,
    versions,
    changeLog,
  });
  registerRepoRoutes(server, {
    scopes: deps.scopes, detector, repos, notify: publish,
    workflows: deps.workflows, deployWorkflow: deps.deployWorkflow, deployRun: deps.deployRun,
  });
  // Which files a reply cites that really exist: the UI links a file reference only when it resolves to a file.
  registerFileRefsRoute(server, {
    scopes: deps.scopes, detector, repos,
    hasLinkedFile: (sessionId, path) => deps.sessions.hasLinkedFile(sessionId, path),
  });
  registerReportRoute(server, { scopes: deps.scopes, detector, sources: reportSources });
  registerNextStepsRoute(server, { scopes: deps.scopes, detector, sources: nextSources });
  registerRelatedPrRoutes(server, {
    scopes: deps.scopes,
    detector,
    tracker: related,
    repos,
    openPrs: deps.openPrs ?? (() => Promise.reject(new Error('GitHub is not available'))),
    notify: publish,
  });
  registerParityRoutes(server, { scopes: deps.scopes, detector, memory: deps.memory, notify: publish });
  // The change's local environment, code-review documents and PR comments (Phase 5.2/5.5).
  envSummaries = registerEnvRoutes(server, { scopes: deps.scopes, detector, repos, runner, envs, clusterLinks, prComments: deps.prComments, notify: publish });

  const dispose = () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
    dropContributor();
    dropWritableDirs();
    dropTools();
    dropReports();
    dropRemoveListener();
    deps.sessions.setCheckProvider(null);
    detector.dispose();
  };
  process.once('exit', dispose);
  return { dispose, runner, state, log, repos, envs, fileRoot: (scope, file) => detector.fileRoot(scope, file) };
}
