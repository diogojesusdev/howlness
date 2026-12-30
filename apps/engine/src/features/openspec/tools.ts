import path from 'node:path';
import type { ChangeLog, ChangeRepos, ChangeReport, Question, RepoTarget, Scope, SessionSummary, TargetRepo } from '@howlness/protocol';
import type { OpenSpecBridge } from '../../pi/tools.js';
import { findChange, listChanges } from './changes.js';
import { changeDigest, oneLine, storeDigest } from './digest.js';
import { recentReport } from './report-gather.js';
import { buildReport, reportText } from './report.js';
import { parseRelatedPr, relatedPrKey, relatedPrsText, type RelatedPrTracker } from './related-prs.js';
import type { LeadRole, ReportContribution } from '../../coordination.js';
import type { StageRunner } from './runner.js';
import { PULL_REQUESTS_OFF } from './runner.js';
import { parseRemote, originOf, repoTargetKey, repoTargetName, type ChangeRef, type TargetRepos } from './repos.js';
import { readSchema } from './schema.js';
import { correctionError, correctionOf, CORRECTION_TOOL_RESULT, DECISION_TOOL_RESULT, matchQuestion, type OpenSpecLog } from './log.js';
import { CHECKS_STAGE, visibleStages, type StageDef } from './stages.js';
import { changeNextSteps, turnEvent } from './next-steps-gather.js';

/**
 * What a session in an OpenSpec root can do through `openspec_status` and
 * `openspec_run_stage` (the PI tools themselves live in pi/tools.ts). Every
 * rule the buttons follow applies here too: the runner refuses with the gate's
 * reason, and the agent gets that reason as the tool result.
 */

const NOTES_MAX = 4000;
const JIRA_KEY = /^[A-Za-z][A-Za-z0-9]{1,9}-\d{1,9}$/;
/** A change-tagged session's pinned steps wait this long for GitHub before going on without the repo facts. */
const PIN_REPORT_TIMEOUT_MS = 2500;

/** Which turn each session is in, so a session starts at most one stage per turn. */
export class TurnTracker {
  #turn = new Map<string, string>();
  #claimed = new Map<string, string>();
  #startedAt = new Map<string, number>();

  /** A turn of `sessionId` started (`run.start`). */
  started(sessionId: string, runId: string, at = Date.now()): void {
    this.#turn.set(sessionId, runId);
    this.#startedAt.set(sessionId, at);
  }

  /** When the session's current (or last) turn started (ms), or null before its first one. */
  startedAt(sessionId: string): number | null {
    return this.#startedAt.get(sessionId) ?? null;
  }

  /**
   * Claims the turn's one stage, or returns false when it is taken. Claimed
   * before the start is awaited: PI runs the tool calls of one message in
   * parallel, so two calls must not both see a free turn.
   */
  claim(sessionId: string): boolean {
    const turn = this.#turn.get(sessionId) ?? `no-turn:${sessionId}`;
    if (this.#claimed.get(sessionId) === turn) return false;
    this.#claimed.set(sessionId, turn);
    return true;
  }

  /** The stage did not start: the turn may try again. */
  release(sessionId: string): void {
    this.#claimed.delete(sessionId);
  }

  /** The run id of the session's current (or last) turn. */
  current(sessionId: string): string | null {
    return this.#turn.get(sessionId) ?? null;
  }

  forget(sessionId: string): void {
    this.#turn.delete(sessionId);
    this.#claimed.delete(sessionId);
    this.#startedAt.delete(sessionId);
  }
}

/** How long one source of a status answer may take before the answer goes on without it. */
const STATUS_WAIT_MS = 12_000;
const OVERVIEW_WAIT_MS = 6_000;
/** Changes whose next step the overview reads. */
const NEXT_READ_MAX = 12;
const REPORT_FRESH_MS = 60_000;

/** The value, or null when it failed or did not come in time. */
const inTime = <T>(promise: Promise<T>, ms: number): Promise<T | null> => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(null), ms);
  timer.unref?.();
  promise.then(resolve, () => resolve(null)).finally(() => clearTimeout(timer));
});

export const SECOND_STAGE = 'A stage was already started in this turn, so this one was not. Start one stage per turn: end your turn now, '
  + 'and start the next one when the result of the first arrives.';

export function openspecBridge(deps: {
  runner: StageRunner;
  turns: TurnTracker;
  /** The scope as it is now (its OpenSpec info can change). */
  scope: () => Scope | null;
  /** The session the tools belong to. */
  sessionId: string;
  /** Its tag: the default change of both tools. */
  change: string | null;
  /** The stage of its tag (null for the Change Master and untagged sessions). */
  stage?: string | null;
  /** The role of the session the tools belong to: the Workspace Master may reach the Change Masters. */
  lead?: LeadRole | null;
  /** Every stage the folder can run, custom ones included (default: the built-ins). */
  stages?: () => StageDef[];
  /** The questions, decisions and corrections of a change, for the digest. */
  changeLog?: (scope: Scope, root: string, change: string) => Promise<ChangeLog>;
  /** The change's local environment as text (empty until one is set up), for the digest. */
  env?: (scopeId: string, change: string) => Promise<string>;
  /** What waits for the user in any session of the change, its sub-agents included. */
  asks?: (scopeId: string, change: string) => string[];
  /** Every change of the scope, the ones in their own checkout included (default: the scope's folder only). */
  changes?: (scope: Scope, root: string) => ReturnType<typeof listChanges>;
  /** The change's picks (`openspec_repos`) and what an agent added to them. */
  repos?: Pick<TargetRepos, 'selected' | 'updateChange' | 'resolve' | 'deployTargets' | 'manualDeploys'> & Partial<Pick<TargetRepos, 'sameRepo'>>;
  /** When a change's K8s env cluster links were last set (the deploy facts). */
  clusterLinks?: { lastLinkedAt(scopeId: string, change: string): number | null };
  /** The other pull requests a change depends on (`openspec_related_pr_add/remove`), and how the UI is told of a change. */
  related?: { tracker: Pick<RelatedPrTracker, 'read' | 'add' | 'remove' | 'list'>; notify: (change: string) => void };
  /** Where the change's code repos stand (pull requests, CI, comments, unpushed work), for the digest. */
  saveStatus?: (report: ChangeReport) => void;
  report?: (scope: Scope, root: string, change: string) => Promise<ChangeReport>;
  /** The change log: `record_decision` and `record_correction` write it. */
  log?: {
    log: OpenSpecLog;
    /** This session's `ask_user` questions. */
    questions: () => Question[];
    /** The stage this session runs (its tag), or null. */
    stage: string | null;
    /** Something was recorded for the change: tell the UI. */
    notify: (change: string) => void;
  };
}): OpenSpecBridge {
  const stageList = () => visibleStages(deps.stages?.() ?? undefined);
  /** The scope and the OpenSpec root; with a change, the root that holds that change (its own checkout, homes.ts). */
  const where = (change?: string | null) => {
    const scope = deps.scope();
    const shared = scope?.openspec?.root;
    if (!scope || !shared) throw new Error('this folder is no longer an OpenSpec root');
    const root = change ? deps.runner.rootOf(scope, shared, change) : shared;
    return { scope, root, schema: readSchema(root) };
  };
  /** Where the next steps read the change's repos, report and K8s links from. */
  const stepSources = () => ({ runner: deps.runner, report: deps.report, repos: deps.repos, clusterLinks: deps.clusterLinks });
  const active = async (root: string) => {
    const scope = deps.scope();
    return (await (scope && deps.changes ? deps.changes(scope, root) : listChanges(root, readSchema(root)))).changes;
  };
  const unknownChange = async (root: string, change: string) => {
    const names = (await active(root)).map((item) => item.id).sort((a, b) => a.localeCompare(b));
    return `No change named "${change}". Active changes: ${names.join(', ') || 'none'}.`;
  };

  return {
    change: deps.change,
    stages: [...stageList().map((stage) => stage.name), CHECKS_STAGE],

    ...(deps.change ? {
      async nextSteps() {
        const { scope, root, schema } = where(deps.change);
        const change = deps.change!;
        const stage = deps.stage ?? null;
        const detail = await deps.runner.detail(scope, root, schema, change);
        const checks = await deps.runner.checks(scope, root, schema, detail.name);
        const self = detail.sessions.find((session) => session.id === deps.sessionId) ?? null;
        const event = turnEvent({ self, stage, turnStartedAt: deps.turns.startedAt(deps.sessionId), code: checks.code, sessions: detail.sessions });
        // Read the repos (GitHub and git) when no recent report exists, within the pin wait: without it CI and deploy facts are missing.
        return (await changeNextSteps(stepSources(), scope, root, detail.name, { stage, event, detail, checks, readRepos: true, reportTimeoutMs: PIN_REPORT_TIMEOUT_MS })).candidates;
      },
    } : {}),

    async status({ change }) {
      try {
        const wanted = change ?? deps.change;
        const { scope, root, schema } = where(wanted === '*' ? null : wanted);
        if (!wanted || wanted === '*') {
          const changes = await active(root);
          const next = new Map<string, string>();
          // The next step reads git: a slow repo leaves its line out instead of holding the whole answer.
          await Promise.all(changes.slice(0, NEXT_READ_MAX).map(async (item) => {
            const found = await inTime(deps.runner.detail(scope, root, schema, item.id), OVERVIEW_WAIT_MS);
            if (found?.next) next.set(item.name, `${found.next.text}${found.next.enabled ? '' : ` (waits: ${found.next.waitText ?? 'not available yet'})`}`);
          }));
          return storeDigest({
            label: scope.openspec?.storeId ? `store "${scope.openspec.storeId}"` : `folder ${scope.label}`,
            schema: scope.openspec?.schema ?? null,
            changes,
            sessionsOf: (name) => deps.runner.changeSessions(scope.id, name),
            factsOf: (name) => {
              const master = deps.runner.changeSessions(scope.id, name).find((session) => session.kind === 'workspace-master' && !session.openspec?.stage && !session.archivedAt);
              return {
                next: next.get(name) ?? null,
                asks: deps.asks?.(scope.id, name) ?? [],
                master: master?.lastResult ? { text: master.lastResult, at: master.lastTurnEndedAt ?? null } : null,
              };
            },
          });
        }
        let detail;
        try {
          detail = await deps.runner.detail(scope, root, schema, wanted);
        } catch (error) {
          if ((error as { status?: number }).status === 404) return unknownChange(root, wanted);
          throw error;
        }
        const name = detail.name;
        // All at once, each with its own limit: git, GitHub and the cluster are slow for reasons of their own, and the user
        // waits for the answer. A report read a moment ago is still true.
        const fresh = recentReport(scope.id, name, REPORT_FRESH_MS);
        const [checks, log, env, result, related] = await Promise.all([
          deps.runner.checks(scope, root, schema, wanted),
          deps.changeLog?.(scope, root, name).catch(() => null) ?? null,
          inTime(deps.env?.(scope.id, name) ?? Promise.resolve(''), STATUS_WAIT_MS),
          fresh ?? (deps.report ? inTime(deps.report(scope, root, name).catch((error: unknown) =>
            'Status of the code repos could not be read: ' + oneLine(error instanceof Error ? error.message : error, 160)), STATUS_WAIT_MS) : ''),
          inTime(deps.related?.tracker.read(scope.id, name).then((value) => relatedPrsText(value.prs)) ?? Promise.resolve(''), STATUS_WAIT_MS),
        ]);
        const snapshot = typeof result === 'string' ? null : result;
        const report = typeof result === 'string' ? result : result ? reportText(result)
          : 'Status of the code repos could not be read in time: GitHub or git is slow. Say so instead of guessing.';
        // Preserve the facts we did read on a timeout. Never substitute a later GitHub read for this reply.
        if (snapshot) deps.saveStatus?.(snapshot);
        else if (deps.saveStatus) {
          const partial = buildReport({ detail, checks: checks.checks, branch: '', repos: [] });
          deps.saveStatus({ ...partial, coverageGap: report || 'Repository information unavailable' });
        }
        const asks = deps.asks?.(scope.id, name) ?? [];
        // Ranked for the asking session's stage when it asks about its own change, else as the Change Master sees it.
        const stage = detail.name === deps.change ? deps.stage ?? null : null;
        const steps = await changeNextSteps(stepSources(), scope, root, detail.name, { stage, detail, checks }).catch(() => null);
        return changeDigest({
          detail, checks: checks.checks, code: checks.code, self: deps.sessionId, log, env, report, related,
          invalidations: steps?.invalidations ?? null, reposRead: steps?.reposRead ?? false, candidates: steps?.candidates ?? null, asks,
        });
      } catch (error) {
        return `Could not read the OpenSpec state: ${error instanceof Error ? error.message : String(error)}`;
      }
    },

    async runStage(input) {
      const stages = stageList();
      const checksRun = input.stage.trim().toLowerCase() === CHECKS_STAGE.toLowerCase();
      if (checksRun && !input.checks?.length) return `Not started: name the checks to run in \`checks\`. Checks: ${stages.filter((item) => item.check).map((item) => item.name).join(', ')}.`;
      const stage = checksRun ? { name: CHECKS_STAGE, check: false } : stages.find((item) => item.name.toLowerCase() === input.stage.trim().toLowerCase());
      if (!stage) return `Not started: "${input.stage}" is not a stage. Stages: ${stages.map((item) => item.name).join(', ')}.`;
      const change = input.change ?? deps.change;
      if (!change) return 'Not started: say which change with `change` (openspec_status with change "*" lists them).';
      if (!deps.turns.claim(deps.sessionId)) return SECOND_STAGE;
      let started = false;
      try {
        const { scope, root, schema } = where();
        const notes = typeof input.notes === 'string' ? input.notes.trim().slice(0, NOTES_MAX) : '';
        let session: SessionSummary;
        try {
          session = await deps.runner.start(scope, root, schema, change, stage.name, {
            notes: notes ? `Notes from the Change Master:\n${notes}` : undefined,
            launchedBy: deps.sessionId,
            coordinated: true,
            ...(checksRun ? { checks: input.checks } : {}),
          });
        } catch (error) {
          if ((error as { status?: number }).status === 404 && /No change/i.test(String((error as Error).message))) return `Not started: ${await unknownChange(root, change)}`;
          throw error;
        }
        started = true;
        const warning = stage.check ? deps.runner.runWarning(scope.id, change, session.id) : null;
        if (session.openspec?.stage === CHECKS_STAGE) {
          return `Started a Checks session for ${change} (session ${session.id}) running ${(session.openspec.checks ?? []).join(', ')} in parallel. `
            + (warning ? `Heads-up: ${warning} Tell the user in your next message. ` : '')
            + 'End your turn now: when it finishes, its combined report arrives as the next message. Hand the findings worth fixing to a fixing session; checks change nothing.';
        }
        return `Started ${stage.name} for ${change} as session ${session.id}. It works on its own and asks the user its own questions. `
          + (warning ? `Heads-up: ${warning} Tell the user in your next message. ` : '')
          + 'End your turn now: when it finishes, its last message arrives as the next message.';
      } catch (error) {
        if ((error as { code?: string }).code === PULL_REQUESTS_OFF) {
          return 'Not started: this workspace is not allowed to open pull requests yet. Ask the user with request_capability (kind "cli", name "gh", state "read-write", '
            + 'reason: to open this change\'s pull requests) and start Open PR again after they allow it.';
        }
        return `Not started: ${error instanceof Error ? error.message : String(error)}`;
      } finally {
        if (!started) deps.turns.release(deps.sessionId);
      }
    },

    async newChange(input) {
      const description = typeof input.description === 'string' ? input.description.trim() : '';
      if (!description) return 'Not created: say what the change is about with `description`.';
      if (description.length > NOTES_MAX) return 'Not created: the description is too long.';
      const key = typeof input.jiraKey === 'string' ? input.jiraKey.trim() : '';
      if (key && !JIRA_KEY.test(key)) return `Not created: "${key}" is not a Jira key (like PROJ-123456). Leave \`jiraKey\` out to name the change from the description.`;
      try {
        const { scope, root, schema } = where();
        const change = await deps.runner.createChange(scope, root, { description, id: input.id, prefix: key ? key.toLowerCase() : undefined });
        const { session } = await deps.runner.changeMaster(scope, root, schema, change);
        deps.log?.notify(change);
        return `Created change "${change}" and its Change Master (session ${session.id}). It is in the workspace's Change picker. `
          + 'No stage has started: hand the work to the Change Master with message_change_master, and let it ask the user whether to start Propose.';
      } catch (error) {
        return `Not created: ${error instanceof Error ? error.message : String(error)}`;
      }
    },

    ...(deps.lead === 'workspace-master'
      ? {
        async changeMasterId(change: string) {
          const { scope, root, schema } = where();
          const wanted = change.trim();
          if (!wanted) throw new Error('say which change');
          let name: string;
          try {
            name = (await deps.runner.detail(scope, root, schema, wanted)).name;
          } catch (error) {
            if ((error as { status?: number }).status === 404) throw new Error(await unknownChange(root, wanted));
            throw error;
          }
          return (await deps.runner.changeMaster(scope, root, schema, name)).session.id;
        },
      }
      : {}),

    ...(deps.repos
      ? {
        async repos(input) {
          try {
            const toolRepos = deps.repos!;
            const wanted = (input.change ?? deps.change ?? '').trim();
            const { scope, root } = where(wanted);
            if (!wanted) return 'Say which change: pass `change` (openspec_status with change "*" lists them).';
            const entry = findChange(root, wanted);
            if (!entry) return `No change named "${wanted}".`;
            const ref: ChangeRef = { name: entry.name, dir: path.join(root, ...entry.rel.split('/')) };
            const single = !scope.openspec?.storeId;
            const action = input.action && input.action !== 'list' ? input.action : 'list';
            if (action === 'list') {
              return [changeReposText(entry.name, await toolRepos.resolve(scope, root, ref, { prs: false })), REPOS_HINT].join('\n\n');
            }
            if (single) return 'Not changed: this folder is its own code repo, so a change has nothing else to pick.';
            if (entry.archived) return `Not changed: ${entry.name} is archived.`;
            const typed = Array.isArray(input.repos) ? input.repos.map((item) => String(item).trim()).filter(Boolean) : [];
            const host = parseRemote(originOf(root))?.host ?? null;
            const parsed = typed.map((item) => repoTargetOf(item, host));
            const unknown = typed.filter((_, index) => !parsed[index]);
            if (unknown.length) {
              return `Not changed: ${unknown.join(', ')} is neither a full folder path nor host/owner/name. Nothing was saved; call openspec_repos again without it.`;
            }
            const targets = parsed.filter((item): item is RepoTarget => !!item);
            const before = toolRepos.selected(scope, entry.name);
            const next = action === 'set'
              ? targets
              : action === 'add'
                ? [...before, ...targets]
                : before.filter((item) => !targets.some((target) => repoTargetKey(target) === repoTargetKey(item) || !!toolRepos.sameRepo?.(target, item)));
            const result = await toolRepos.updateChange(scope, root, ref, next, 'agent');
            const lines = [changeReposText(entry.name, result)];
            const nextKeys = new Set(next.map(repoTargetKey));
            const kept = before.filter((item) => !nextKeys.has(repoTargetKey(item)) && !next.some((target) => !!toolRepos.sameRepo?.(target, item))
              && result.repos.some((row) => row.target && repoTargetKey(row.target) === repoTargetKey(item)));
            if (kept.length) {
              lines.push(`${kept.map((item) => repoTargetName(item)).join(', ')} stays: the user picked it, and only the user removes their own picks.`);
            }
            const broken = result.repos.filter((row) => row.state === 'no-scope');
            if (broken.length) lines.push(`${broken.map((row) => row.name).join(', ')} could not be added as a folder or repo: ask the user to add it.`);
            return lines.join('\n\n');
          } catch (error) {
            return `Not changed: ${error instanceof Error ? error.message : String(error)}`;
          }
        },
      }
      : {}),

    ...(deps.related
      ? {
        async relatedPrAdd(input) {
          return relatedPrChange('add', input);
        },
        async relatedPrRemove(input) {
          return relatedPrChange('remove', input);
        },
      }
      : {}),

    ...(deps.log ? logTools(deps.log, { where, change: deps.change, sessionId: deps.sessionId, unknownChange }) : {}),
  };

  /** `openspec_related_pr_add` and `openspec_related_pr_remove`: the change's tracked pull requests, as the Related PRs section shows them. */
  async function relatedPrChange(action: 'add' | 'remove', input: { change?: string; pr: string }): Promise<string> {
    const related = deps.related!;
    const verb = action === 'add' ? 'added' : 'removed';
    try {
      const wanted = (input.change ?? deps.change ?? '').trim();
      const { scope, root } = where(wanted);
      if (!wanted) return 'Not changed: say which change with `change` (openspec_status with change "*" lists them).';
      const entry = findChange(root, wanted);
      if (!entry) return `Not changed: ${await unknownChange(root, wanted)}`;
      if (entry.archived) return `Not changed: ${entry.name} is archived.`;
      const ref = parseRelatedPr(String(input.pr ?? ''), parseRemote(originOf(root))?.host ?? null);
      if (!ref) {
        return `Not changed: "${input.pr}" is not a pull request. Pass its URL (https://host/owner/repo/pull/12) or host/owner/repo#12 (owner/repo#12 on the store's host).`;
      }
      const label = `${ref.repo}#${ref.number}`;
      let text: string;
      if (action === 'add') {
        const before = related.tracker.list(scope.id, entry.name).some((item) => relatedPrKey(item) === relatedPrKey(ref));
        const state = await related.tracker.add(scope.id, entry.name, ref, 'agent');
        text = before
          ? `${label} is already tracked for ${entry.name}.`
          : `Now tracking ${label}${state.title ? ` ("${state.title}")` : ''} for ${entry.name}: it shows in the Related PRs section of the progress sidebar.`;
      } else {
        const result = related.tracker.remove(scope.id, entry.name, ref, 'agent');
        text = result.removed
          ? `Stopped tracking ${label} for ${entry.name}.`
          : result.kept
            ? `${label} stays: the user added it, and only the user removes their own entries.`
            : `${label} was not tracked for ${entry.name}.`;
      }
      related.notify(entry.name);
      const list = relatedPrsText((await related.tracker.read(scope.id, entry.name).catch(() => ({ prs: [] }))).prs);
      return list ? `${text}\n\n${list}` : text;
    } catch (error) {
      return `Not ${verb}: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
}

/** `record_decision` and `record_correction`: both write howlness's log of the change, never the store. */
function logTools(
  log: NonNullable<Parameters<typeof openspecBridge>[0]['log']>,
  context: {
    where: (change?: string | null) => { scope: Scope; root: string };
    change: string | null;
    sessionId: string;
    unknownChange: (root: string, change: string) => Promise<string>;
  },
): Pick<OpenSpecBridge, 'recordDecision' | 'recordCorrection'> {
  /** The change a call is about, or the text to return instead. */
  const target = async (wanted: string | undefined): Promise<{ scope: Scope; change: string } | string> => {
    const change = wanted ?? context.change;
    const { scope, root } = context.where(change);
    if (!change) return 'Not recorded: say which change with `change` (openspec_status with change "*" lists them).';
    const entry = findChange(root, change);
    if (!entry) return `Not recorded: ${await context.unknownChange(root, change)}`;
    return { scope, change: entry.name };
  };
  return {
    async recordDecision(input) {
      try {
        const decision = input.decision.trim();
        if (!decision) return 'Not recorded: the decision is empty. Call record_decision again with the decision.';
        const found = await target(input.change);
        if (typeof found === 'string') return found;
        const question = matchQuestion(log.questions(), input.question);
        log.log.recordDecision(found.scope.id, {
          change: found.change,
          stage: log.stage,
          sessionId: context.sessionId,
          questionId: question?.id ?? null,
          question: question ? null : input.question ?? null,
          text: decision,
          reason: input.reason ?? null,
        });
        log.notify(found.change);
        return DECISION_TOOL_RESULT;
      } catch (error) {
        return `Not recorded: ${error instanceof Error ? error.message : String(error)}`;
      }
    },
    async recordCorrection(input) {
      try {
        const correction = correctionOf(input.args);
        if (!correction) return correctionError();
        const found = await target(input.change);
        if (typeof found === 'string') return found;
        log.log.recordCorrection(found.scope.id, { ...correction, change: found.change, stage: log.stage, sessionId: context.sessionId });
        log.notify(found.change);
        return CORRECTION_TOOL_RESULT;
      } catch (error) {
        return `Not recorded: ${error instanceof Error ? error.message : String(error)}`;
      }
    },
  };
}

/** One line per repo of a change, as the agent reads them (`openspec_repos`). */
function changeReposText(change: string, repos: ChangeRepos): string {
  if (!repos.repos.length) return `Change ${change} has no code repos picked yet, so its code stages cannot start.`;
  const lines = repos.repos.map((row: TargetRepo) => `- ${row.repo ?? row.name}${row.self || row.agent ? '' : ' [picked by the user: only they remove it]'}: ${row.state === 'ready'
    ? `ready in ${row.dir} (branch ${repos.branch}${row.changed ? `, ${row.changed} uncommitted` : ''})`
    : row.state === 'missing'
      ? `the change has no worktree there yet (Prepare makes it on ${repos.branch})`
      : row.note ?? row.state}`);
  return `Change ${change} works in:\n${lines.join('\n')}`;
}

/** Where candidate repos come from now that no workspace list exists. */
const REPOS_HINT = 'Candidates: read REPOS.md (and REPOS.local.md) at the store root, which lists the code repos; a change\'s repos are almost always a subset of it. '
  + 'Name a repo by its full folder path or host/owner/name.';

/** What the agent typed as a target: a full folder path, a URL, `host/owner/name`, or `owner/name` on the store's host. */
export function repoTargetOf(text: string, defaultHost: string | null): RepoTarget | null {
  const value = String(text).trim().replace(/^git clone\s+/i, '').replace(/\.git$/, '').trim();
  if (!value) return null;
  if (/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(value)) return { kind: 'folder', path: value };
  const remote = value.includes('://') || value.includes('@') ? parseRemote(value) : null;
  if (remote) return { kind: 'repo', host: remote.host, repo: remote.repo };
  const parts = value.replace(/^\/+/, '').split('/').filter(Boolean);
  if (parts.length >= 3) return { kind: 'repo', host: parts[0]!.toLowerCase(), repo: `${parts[1]}/${parts[2]}` };
  if (parts.length === 2) return defaultHost ? { kind: 'repo', host: defaultHost, repo: parts.join('/') } : null;
  return null;
}

/**
 * How a tagged session is named in the report its Workspace Master gets when it
 * ends a turn (the core writes the report: coordination.ts `childReport`).
 */
export function reportContribution(child: SessionSummary, digest: string): ReportContribution | null {
  const tag = child.openspec;
  if (!tag) return null;
  const isChangeMaster = child.kind === 'workspace-master' && !tag.stage;
  return {
    label: tag.stage ? `The ${tag.stage} session` : isChangeMaster ? 'The Change Master' : 'The task session',
    context: `of change ${tag.change}`,
    extra: digest,
  };
}
