import {
  APPROACH_PATTERN_IDS,
  type ApproachApplyOutcome,
  type ApproachDiffStat,
  type ApproachEvalResult,
  type ApproachFinding,
  type ApproachGuardCode,
  type ApproachParticipant,
  type ApproachPatternId,
  type ApproachProposal,
  type ApproachRunResult,
  type ApproachVerdict,
  type ApproachVote,
  type TimelineItem,
} from '@howlness/protocol';
import {
  applyPatchToBase,
  captureWorktreeDiff,
  checkBaseUnchanged,
  checkWorktreeBase,
  createRunWorktree,
  integrateLanePatches,
  removeRunRoot,
  removeRunWorktree,
  runEvalCommand,
  type CapturedDiff,
  type RunWorktree,
} from './approach-worktrees.js';

/**
 * Native orchestration executors (`run_approach`): phase 2's single-session patterns (builder-verifier,
 * council-of-models, specialist-reviewers) and phase 3's worktree-backed patterns (best-of-n, parallel-lanes). The
 * flow here is pure orchestration over a host that spawns participant sub-agent sessions (with an optional working
 * folder override), persists the run card and reports live updates — the calling SessionHost supplies those, so
 * parsing, model choice, anonymisation, tally, worktree guards and failure handling stay unit-testable without a
 * provider.
 */
export type ApproachRunTimelineItem = Extract<TimelineItem, { kind: 'approach-run' }>;

/** The specialist aspects used when the caller names none. */
export const DEFAULT_ASPECTS = ['security', 'edge cases', 'UX and user-visible behaviour', 'code simplicity', 'performance'];
/** Most models one council may use (each costs a proposal and a vote). */
export const MAX_COUNCIL_MODELS = 4;
const MAX_PARALLEL = 3;
const EFFORTS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'];
/** best-of-n runs 2 by default and at most 3 attempts (the existing sub-agent concurrency cap); 1 is not a choice. */
export const DEFAULT_ATTEMPTS = 2;
export const MAX_ATTEMPTS = 3;
/** parallel-lanes takes 2 to 4 disjoint lanes; at most 3 sub-agents run at once (the 4th waits for a slot). */
export const MAX_LANES = 4;
export const DEFAULT_EVAL_TIMEOUT_MS = 120_000;
const MIN_EVAL_TIMEOUT_SECONDS = 0.1;
const MAX_EVAL_TIMEOUT_SECONDS = 600;
const WORKTREE_PATTERNS: readonly ApproachPatternId[] = ['best-of-n', 'parallel-lanes'];

/** Whether this pattern cuts isolated worktrees and applies changes back to the base working tree. */
export function isWorktreePattern(pattern: ApproachPatternId | string): pattern is 'best-of-n' | 'parallel-lanes' {
  return WORKTREE_PATTERNS.includes(pattern as ApproachPatternId);
}

export interface ApproachRunParams {
  pattern: ApproachPatternId;
  reason?: string;
  // builder-verifier
  task?: string;
  what?: string;
  files: string[];
  diff?: string;
  model?: string;
  verifierModel?: string;
  effort?: string;
  // specialist-reviewers
  target?: string;
  aspects: string[];
  // council-of-models
  question?: string;
  context?: string;
  models: string[];
  // best-of-n
  evalCommand?: string;
  evalTimeoutMs?: number;
  attempts?: number;
  // parallel-lanes
  lanes: Array<{ name: string; task: string; area?: string; files: string[] }>;
}

export interface ApproachParticipantRequest {
  id: string;
  role: ApproachParticipant['role'];
  label: string;
  detail?: string;
  preset?: string;
  readOnly?: boolean;
  model?: string;
  effort?: string;
  prompt: string;
  /** best-of-n / parallel-lanes: the isolated worktree cwd the child session runs in. */
  cwd?: string;
  /** best-of-n / parallel-lanes: recorded on the child session and the run row. */
  worktree?: string;
  branch?: string;
}

export interface ApproachParticipantOutcome {
  ok: boolean;
  text: string;
  childId?: string;
  costUsd?: number;
  tokensIn?: number;
  tokensOut?: number;
  stopped?: boolean;
  error?: string;
}

export interface ApproachRunHost {
  /** The models this session can start sessions with (`list_sessions` refs: `openrouter/org/model`, `deepseek/...`, `copilot/...`). */
  models(): string[];
  /** Spawn one participant: a quiet child session (the run card shows it, not a sub-agent card). */
  spawn(request: ApproachParticipantRequest, signal?: AbortSignal): Promise<ApproachParticipantOutcome>;
  /** Persist and publish the run item after every change. */
  update(item: ApproachRunTimelineItem): void;
  now(): string;
  /** Worktree-backed patterns: the session base folder and a per-run root for attempt/lane worktrees. */
  workspace?(): { baseDir: string; worktreesRoot: string } | { error: string };
  /** Drop a quiet participant child session once its worktree was removed (best effort). */
  discard?(childId: string): Promise<void> | void;
}

export interface ApproachRunOutcome {
  item: ApproachRunTimelineItem;
  text: string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const list = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.map((entry) => text(entry)).filter(Boolean))] : []);
const oneLine = (value: string, max = 160): string => {
  const flat = String(value ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const clip = (value: string, max = 6000): string => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function evalSummary(evaluated: ApproachEvalResult | undefined): string {
  if (!evaluated) return 'No eval';
  if (evaluated.status === 'passed') return 'Eval passed';
  if (evaluated.status === 'failed') return `Eval failed (exit ${evaluated.exitCode ?? '?'})`;
  if (evaluated.status === 'timeout') return 'Eval timed out';
  if (evaluated.status === 'stopped') return 'Stopped during eval';
  return 'Eval error';
}

/** A model's family for council diversity: one per provider/org so different families propose (`openrouter/anthropic/...`). */
export function modelFamily(reference: string): string {
  const parts = String(reference ?? '').toLowerCase().split('/').filter(Boolean);
  if (parts[0] === 'openrouter' && parts.length >= 3) return `openrouter:${parts[1]}`;
  if (parts[0] === 'copilot') return 'copilot';
  if (parts[0] === 'deepseek') return 'deepseek';
  return parts[0] ?? reference;
}

/** Up to `count` models, one from each distinct family first, then distinct refs to fill (the mock provider has one family). */
export function pickCouncilModels(available: string[], count = 3): string[] {
  const refs = [...new Set(available.map((entry) => text(entry)).filter(Boolean))];
  const wanted = Math.max(2, Math.min(MAX_COUNCIL_MODELS, Math.trunc(count) || 3));
  const picked: string[] = [];
  const families = new Set<string>();
  for (const reference of refs) {
    if (picked.length >= wanted) break;
    const family = modelFamily(reference);
    if (families.has(family)) continue;
    families.add(family);
    picked.push(reference);
  }
  for (const reference of refs) {
    if (picked.length >= wanted) break;
    if (!picked.includes(reference)) picked.push(reference);
  }
  return picked;
}

/** Check a caller-named model against what this session offers; empty when fine. */
function modelProblem(reference: string, field: string, available: string[]): string | null {
  if (!reference) return null;
  if (available.includes(reference)) return null;
  return `${field} "${reference}" is not a model this session can use${available.length ? `; available: ${available.slice(0, 12).join(', ')}` : ' (none available)'}.`;
}

/** Validate the tool input and pick the council models; plain error text when the call cannot start. */
export function prepareApproach(raw: unknown, available: string[]): { ok: true; params: ApproachRunParams } | { ok: false; error: string } {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pattern = text(input.pattern).toLowerCase() as ApproachPatternId;
  if (!APPROACH_PATTERN_IDS.includes(pattern)) {
    return { ok: false, error: `pattern must be one of: ${APPROACH_PATTERN_IDS.join(', ')}.` };
  }
  const reason = text(input.reason).slice(0, 300) || undefined;
  const files = list(input.files);
  const effort = text(input.effort) || undefined;
  if (effort && !EFFORTS.includes(effort)) return { ok: false, error: `effort must be one of: ${EFFORTS.join(', ')}.` };
  const base = { pattern, reason, files, effort, aspects: [] as string[], models: [] as string[], lanes: [] as ApproachRunParams['lanes'] };

  if (pattern === 'builder-verifier') {
    const task = text(input.task) || undefined;
    const what = text(input.what) || undefined;
    const diff = text(input.diff) || undefined;
    if (!task && !what && !diff && files.length === 0) {
      return { ok: false, error: 'builder-verifier needs `task` (a builder does the work, then a fresh verifier checks it), or `what` / `files` / `diff` to verify work already done.' };
    }
    const model = text(input.model) || undefined;
    const verifierModel = text(input.verifier_model) || undefined;
    for (const [reference, field] of [[model, 'model'], [verifierModel, 'verifier_model']] as const) {
      const problem = modelProblem(reference ?? '', field, available);
      if (problem) return { ok: false, error: problem };
    }
    return { ok: true, params: { ...base, task, what, diff, model, verifierModel } };
  }

  if (pattern === 'best-of-n') {
    const task = text(input.task);
    if (!task) return { ok: false, error: 'best-of-n needs a `task` (what each attempt should do).' };
    const evalCommand = text(input.eval);
    if (!evalCommand) {
      return { ok: false, error: 'best-of-n needs an `eval` command: a deterministic shell command run in each attempt worktree, where exit 0 passes.' };
    }
    let attempts = DEFAULT_ATTEMPTS;
    if (input.attempts !== undefined && input.attempts !== null && input.attempts !== '') {
      const count = typeof input.attempts === 'number' ? input.attempts : Number(input.attempts);
      if (!Number.isInteger(count) || count < 2 || count > MAX_ATTEMPTS) {
        return { ok: false, error: `attempts must be a whole number from 2 to ${MAX_ATTEMPTS} (got ${JSON.stringify(input.attempts)}).` };
      }
      attempts = count;
    }
    let evalTimeoutMs = DEFAULT_EVAL_TIMEOUT_MS;
    if (input.eval_timeout !== undefined && input.eval_timeout !== null && input.eval_timeout !== '') {
      const seconds = typeof input.eval_timeout === 'number' ? input.eval_timeout : Number(input.eval_timeout);
      if (!Number.isFinite(seconds) || seconds < MIN_EVAL_TIMEOUT_SECONDS || seconds > MAX_EVAL_TIMEOUT_SECONDS) {
        return { ok: false, error: `eval_timeout must be a number of seconds from ${MIN_EVAL_TIMEOUT_SECONDS} to ${MAX_EVAL_TIMEOUT_SECONDS}.` };
      }
      evalTimeoutMs = Math.round(seconds * 1000);
    }
    const model = text(input.model) || undefined;
    const problem = modelProblem(model ?? '', 'model', available);
    if (problem) return { ok: false, error: problem };
    return { ok: true, params: { ...base, task, model, evalCommand, evalTimeoutMs, attempts } };
  }

  if (pattern === 'parallel-lanes') {
    if (!Array.isArray(input.lanes) || input.lanes.length < 2 || input.lanes.length > MAX_LANES) {
      const got = Array.isArray(input.lanes) ? input.lanes.length : 0;
      return { ok: false, error: `parallel-lanes needs 2 to ${MAX_LANES} \`lanes\` (got ${got}); give each a short \`name\` and a \`task\`.` };
    }
    const lanes: ApproachRunParams['lanes'] = [];
    const seen = new Set<string>();
    for (let index = 0; index < input.lanes.length; index += 1) {
      const raw = input.lanes[index];
      const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const name = text(item.name);
      const task = text(item.task);
      if (!name) return { ok: false, error: `lane ${index + 1} needs a short \`name\`.` };
      if (name.length > 40) return { ok: false, error: `lane name "${name}" is too long (max 40 characters).` };
      if (!task) return { ok: false, error: `lane "${name}" needs a \`task\`.` };
      const key = name.toLowerCase();
      if (seen.has(key)) return { ok: false, error: `lane names must be unique; duplicate "${name}".` };
      seen.add(key);
      lanes.push({ name, task, ...(text(item.area) ? { area: text(item.area) } : {}), files: list(item.files) });
    }
    const model = text(input.model) || undefined;
    const problem = modelProblem(model ?? '', 'model', available);
    if (problem) return { ok: false, error: problem };
    return { ok: true, params: { ...base, model, lanes } };
  }

  if (pattern === 'specialist-reviewers') {
    const target = text(input.target) || undefined;
    const requested = list(input.aspects);
    if (requested.length > DEFAULT_ASPECTS.length) return { ok: false, error: `give at most ${DEFAULT_ASPECTS.length} aspects (got ${requested.length}).` };
    const aspects = requested.length ? requested : [...DEFAULT_ASPECTS];
    const model = text(input.model) || undefined;
    const problem = modelProblem(model ?? '', 'model', available);
    if (problem) return { ok: false, error: problem };
    if (!target && files.length === 0 && !text(input.diff) && !text(input.what)) {
      return { ok: true, params: { ...base, target: 'the current working tree changes in this folder', aspects, model } };
    }
    return { ok: true, params: { ...base, target, aspects, model, what: text(input.what) || undefined, diff: text(input.diff) || undefined } };
  }

  // council-of-models
  const question = text(input.question);
  if (!question) return { ok: false, error: 'council-of-models needs a `question` (the design or strategy question to put to the models).' };
  const requested = list(input.models);
  const availableRefs = [...new Set(available.map((entry) => text(entry)).filter(Boolean))];
  let models: string[];
  if (requested.length) {
    for (const reference of requested) {
      const problem = modelProblem(reference, 'models', availableRefs);
      if (problem) return { ok: false, error: problem };
    }
    if (requested.length < 2) return { ok: false, error: 'council-of-models needs at least two models to propose and vote (give 2 to 4 in `models`, or omit it).' };
    models = requested.slice(0, MAX_COUNCIL_MODELS);
  } else {
    const rawCount = typeof input.count === 'number' && Number.isFinite(input.count) ? Math.trunc(input.count) : 3;
    const count = Math.max(2, Math.min(MAX_COUNCIL_MODELS, rawCount));
    if (availableRefs.length < 2) return { ok: false, error: `council-of-models needs at least two models to propose and vote; this session offers ${availableRefs.length ? availableRefs.join(', ') : 'none'}.` };
    models = pickCouncilModels(availableRefs, count);
  }
  return { ok: true, params: { ...base, question, context: text(input.context) || undefined, models } };
}

/** The verdict a code reviewer ends with (`VERDICT: APPROVE / APPROVE_WITH_CHANGES / REVISE`); UNKNOWN when missing. */
export function parseVerdict(report: string): ApproachVerdict {
  const match = /VERDICT\s*:\s*(APPROVE_WITH_CHANGES|APPROVE|REVISE)\b/i.exec(String(report ?? ''));
  return match ? (match[1]!.toUpperCase() as ApproachVerdict) : 'UNKNOWN';
}

/** One finding per line: `- [high|medium|low] path:line — what is wrong — concrete fix`. Unstructured answers become one unknown finding. */
export function parseFindings(aspect: string, report: string): ApproachFinding[] {
  const findings: ApproachFinding[] = [];
  for (const raw of String(report ?? '').split(/\r?\n/)) {
    const match = /^\s*[-*]\s*\[(high|medium|low|unknown)\]\s*(.+)$/i.exec(raw);
    if (!match) continue;
    const rest = match[2]!.trim();
    const parts = rest.split(/\s+[—–]\s+|\s+-\s+/).map((part) => part.trim()).filter(Boolean);
    const severity = match[1]!.toLowerCase() as ApproachFinding['severity'];
    if (parts.length >= 2) {
      findings.push({ severity, aspect, location: parts[0] ?? '', problem: parts[1] ?? '', fix: parts.slice(2).join(' — ') });
    } else {
      findings.push({ severity, aspect, location: '', problem: rest, fix: '' });
    }
  }
  const trimmed = String(report ?? '').trim();
  if (findings.length === 0 && trimmed && !/^no findings\b/i.test(trimmed)) {
    findings.push({ severity: 'unknown', aspect, location: '', problem: oneLine(trimmed, 300), fix: '' });
  }
  return findings;
}

const SEVERITY_ORDER: Record<ApproachFinding['severity'], number> = { high: 0, medium: 1, low: 2, unknown: 3 };

/** Merge duplicate findings from different aspects, keep the higher severity and order by severity first. */
export function mergeFindings(findings: ApproachFinding[]): ApproachFinding[] {
  const merged: ApproachFinding[] = [];
  const index = new Map<string, number>();
  for (const finding of findings) {
    const key = `${finding.location.toLowerCase()}|${finding.problem.toLowerCase().replace(/\s+/g, ' ').slice(0, 140)}`;
    const at = index.get(key);
    if (at === undefined) {
      index.set(key, merged.length);
      merged.push({ ...finding });
      continue;
    }
    const existing = merged[at]!;
    const aspects = [...new Set([...existing.aspect.split(', ').filter(Boolean), finding.aspect])].join(', ');
    merged[at] = {
      ...existing,
      aspect: aspects,
      severity: SEVERITY_ORDER[finding.severity] < SEVERITY_ORDER[existing.severity] ? finding.severity : existing.severity,
      fix: existing.fix || finding.fix,
      location: existing.location || finding.location,
      problem: existing.problem || finding.problem,
    };
  }
  return merged.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.aspect.localeCompare(b.aspect) || a.location.localeCompare(b.location));
}

/** A voter's answer: `WINNER: A`, optional `RANKING: A, B, C`, optional `REASON: …`. Null when no valid winner label is given. */
export function parseVote(labels: string[], report: string): { winner: string; ranking?: string[]; reason?: string } | null {
  const allowed = new Set(labels.map((label) => label.toUpperCase()));
  const body = String(report ?? '');
  const winner = /^\s*WINNER\s*:\s*([A-Za-z])\b/m.exec(body)?.[1]?.toUpperCase();
  if (!winner || !allowed.has(winner)) return null;
  const rankingRaw = /^\s*RANKING\s*:\s*(.+)$/m.exec(body)?.[1] ?? '';
  const ranking = (rankingRaw.match(/\b[A-Za-z]\b/g) ?? []).map((letter) => letter.toUpperCase()).filter((letter) => allowed.has(letter) && letter !== winner);
  const reason = /^\s*REASON\s*:\s*(.+)$/m.exec(body)?.[1]?.trim();
  const ordered = [...new Set([winner, ...ranking])];
  return { winner, ...(ordered.length > 1 ? { ranking: ordered } : {}), ...(reason ? { reason: oneLine(reason, 240) } : {}) };
}

/** Vote counts per proposal label (winner votes of valid ballots), highest first. */
export function tallyVotes(votes: ApproachVote[], labels: string[]): Array<{ label: string; votes: number }> {
  const counts = new Map(labels.map((label) => [label, 0]));
  for (const vote of votes) if (vote.ok && vote.winner && counts.has(vote.winner)) counts.set(vote.winner, (counts.get(vote.winner) ?? 0) + 1);
  return [...counts.entries()].map(([label, votes]) => ({ label, votes })).sort((a, b) => b.votes - a.votes || a.label.localeCompare(b.label));
}

/** The winning label, or a tie sentence when the top count is shared. */
export function recommendationOf(tally: Array<{ label: string; votes: number }>): string | undefined {
  const top = tally[0];
  if (!top || top.votes === 0) return undefined;
  const tied = tally.filter((entry) => entry.votes === top.votes);
  if (tied.length > 1) return `Tie between ${tied.map((entry) => entry.label).join(' and ')}`;
  return top.label;
}

function builderPrompt(params: ApproachRunParams): string {
  return `You are the builder in a builder-verifier run. Do the task in this folder and verify your own work before answering.
Task:
${params.task}
${params.what ? `\nContext:\n${params.what}\n` : ''}
Reply with: what you changed (the files), what you ran to check it and the result. A separate fresh verifier will check your work against the task, using this report and the files on disk.`;
}

function verifierPrompt(params: ApproachRunParams, builderSummary?: string): string {
  const brief = params.task ?? params.what ?? params.target ?? 'Verify the described work.';
  const files = params.files.length ? `\nFiles involved:\n${params.files.map((file) => `- ${file}`).join('\n')}\n` : '\nInspect the working tree changes in this folder (git status / git diff) and the real files.\n';
  return `You are the verifier in a builder-verifier run. You did not write this work: check it against the task and the real files on disk (read them and run the relevant checks with your tools). Do not edit, stage, commit or push anything.
Task / what to verify:
${brief}
${params.what && params.task ? `\nWhat was done:\n${params.what}\n` : ''}${builderSummary ? `\nWhat the builder reported:\n${builderSummary}\n` : ''}${files}${params.diff ? `\nDiff provided by the caller:\n${clip(params.diff, 20_000)}\n` : ''}
Report findings ordered by severity with file:line, what is wrong and a concrete fix, then end with a verdict line: VERDICT: APPROVE, APPROVE_WITH_CHANGES or REVISE.`;
}

function councilQuestion(params: ApproachRunParams): string {
  return `${params.question}${params.context ? `\n\nContext:\n${params.context}` : ''}`;
}

function proposerPrompt(params: ApproachRunParams): string {
  return `You are one of several models asked to propose a solution. Do not mention which model or provider you are.
Question / design task:
${councilQuestion(params)}

Reply with a concise, self-contained proposal in markdown: your recommendation, the key steps or design, and the main trade-offs.`;
}

function voterPrompt(params: ApproachRunParams, proposals: ApproachProposal[]): string {
  const blocks = proposals.map((proposal) => `[${proposal.label}]\n${clip(proposal.text, 6000)}`).join('\n\n---\n\n');
  return `You are voting on anonymous proposals to the same question. The model names are withheld; judge only what each proposal says.
Question / design task:
${councilQuestion(params)}

Proposals:
${blocks}

Reply with exactly these lines:
WINNER: <one of ${proposals.map((proposal) => proposal.label).join(', ')}>
RANKING: <the labels from best to worst, comma separated>
REASON: <one sentence>`;
}

function reviewerPrompt(params: ApproachRunParams, aspect: string): string {
  const target = params.target ?? 'the work described below';
  return `You are a specialist reviewer for this aspect only: ${aspect}.
Review ${target} in this folder: read the real files and lines. Look only through the ${aspect} lens. Do not edit, stage, commit or push anything.
${params.what ? `\nWork described:\n${params.what}\n` : ''}${params.files.length ? `\nFiles involved:\n${params.files.map((file) => `- ${file}`).join('\n')}\n` : ''}${params.diff ? `\nDiff provided by the caller:\n${clip(params.diff, 20_000)}\n` : ''}
Return each finding on its own line in exactly this format:
- [high|medium|low] path:line — what is wrong — concrete fix
If there are none, reply exactly: No findings.`;
}

function aspectLabel(aspect: string): string {
  const cleaned = aspect.trim();
  return `${cleaned.charAt(0).toUpperCase()}${cleaned.slice(1)}${/reviewer$/i.test(cleaned) ? '' : ' reviewer'}`;
}

function attemptPrompt(params: ApproachRunParams, index: number, total: number): string {
  return `You are attempt ${index} of ${total} in a best-of-N run. Do the task in this worktree: your current folder is an isolated git worktree cut from the base commit. Work only in this folder.
Task:
${params.task}
${params.files.length ? `\nFiles involved:\n${params.files.map((file) => `- ${file}`).join('\n')}\n` : ''}
Make the change yourself with your tools; do not commit, stage or push (leave your edits in the working tree). An automated eval will run in this worktree after you finish; make the task pass it. Reply with a short summary of what you changed and any checks you ran.`;
}

function lanePrompt(params: ApproachRunParams, lane: ApproachRunParams['lanes'][number]): string {
  return `You are working on lane "${lane.name}" in a parallel-lanes run. Your current folder is an isolated git worktree cut from the base commit; work only in this folder and only on this lane's disjoint area — do not touch files or concerns owned by the other lanes.
Lane: ${lane.name}${lane.area ? `\nArea: ${lane.area}` : ''}${lane.files.length ? `\nFiles / area hints:\n${lane.files.map((file) => `- ${file}`).join('\n')}` : ''}
Task:
${lane.task}
${params.files.length ? `\nShared context files:\n${params.files.map((file) => `- ${file}`).join('\n')}\n` : ''}
Make the change yourself with your tools; do not commit, stage or push (leave your edits in the working tree). Reply with a short summary of what you changed.`;
}

/** Run the chosen pattern to completion (or stop), publishing the card as participants come and go. */
export async function executeApproachRun(initial: ApproachRunTimelineItem, params: ApproachRunParams, host: ApproachRunHost, signal?: AbortSignal): Promise<ApproachRunOutcome> {
  let current: ApproachRunTimelineItem = { ...initial, pattern: params.pattern, ...(params.reason ? { reason: params.reason } : {}), state: 'running', participants: [] };
  const withTotals = (item: ApproachRunTimelineItem): ApproachRunTimelineItem => {
    let costUsd = 0;
    let anyCost = false;
    let tokensIn = 0;
    let tokensOut = 0;
    for (const participant of item.participants) {
      if (participant.costUsd != null) {
        costUsd += participant.costUsd;
        anyCost = true;
      }
      tokensIn += participant.tokensIn ?? 0;
      tokensOut += participant.tokensOut ?? 0;
    }
    const next: ApproachRunTimelineItem = { ...item };
    if (anyCost) next.costUsd = costUsd;
    if (tokensIn || tokensOut) {
      next.tokensIn = tokensIn;
      next.tokensOut = tokensOut;
    }
    return next;
  };
  const set = (patch: Partial<ApproachRunTimelineItem>): void => {
    current = withTotals({ ...current, ...patch });
    host.update(current);
  };
  const patchParticipant = (id: string, patch: Partial<ApproachParticipant>): void => {
    set({ participants: current.participants.map((participant) => (participant.id === id ? { ...participant, ...patch } : participant)) });
  };
  const spawnWithRetry = async (request: ApproachParticipantRequest): Promise<ApproachParticipantOutcome> => {
    let last: ApproachParticipantOutcome = { ok: false, text: 'The participant did not run.', error: 'The participant did not run.' };
    for (let attempt = 0; attempt < 6; attempt += 1) {
      if (signal?.aborted) return { ok: false, text: '', stopped: true };
      try {
        last = await host.spawn(request, signal);
      } catch (error) {
        return { ok: false, text: error instanceof Error ? error.message : String(error), error: error instanceof Error ? error.message : String(error) };
      }
      if (last.ok || last.stopped || !/Too many sub-agents/i.test(last.error ?? last.text ?? '')) return last;
      await sleep(150 * (attempt + 1));
    }
    return last;
  };
  interface Ran { id: string; ok: boolean; stopped: boolean; text: string; }
  const runParticipant = async (request: ApproachParticipantRequest): Promise<Ran> => {
    const participant: ApproachParticipant = {
      id: request.id, role: request.role, label: request.label,
      ...(request.detail ? { detail: request.detail } : {}),
      ...(request.preset ? { preset: request.preset } : {}),
      model: request.model ?? null,
      state: 'running',
    };
    set({ participants: [...current.participants, participant] });
    const outcome = await spawnWithRetry(request);
    const stopped = outcome.stopped === true || (!!signal?.aborted && !outcome.ok);
    const state: ApproachParticipant['state'] = stopped ? 'stopped' : outcome.ok ? 'done' : 'failed';
    const summary = state === 'done' ? oneLine(outcome.text, 140) || 'Done' : state === 'stopped' ? 'Stopped' : oneLine(outcome.error ?? outcome.text ?? 'Failed', 140) || 'Failed';
    patchParticipant(request.id, {
      ...(outcome.childId ? { childId: outcome.childId } : {}),
      state, summary,
      ...(outcome.costUsd != null ? { costUsd: outcome.costUsd } : {}),
      ...(outcome.tokensIn != null ? { tokensIn: outcome.tokensIn } : {}),
      ...(outcome.tokensOut != null ? { tokensOut: outcome.tokensOut } : {}),
    });
    return { id: request.id, ok: outcome.ok && !stopped, stopped, text: outcome.text };
  };
  const runLimited = async (requests: ApproachParticipantRequest[]): Promise<Ran[]> => {
    const results = new Array<Ran>(requests.length);
    let next = 0;
    const worker = async () => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= requests.length) return;
        results[index] = await runParticipant(requests[index]!);
      }
    };
    await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, requests.length) }, () => worker()));
    return results;
  };

  let result: ApproachRunResult | undefined;
  let state: ApproachRunTimelineItem['state'] = 'running';
  let error: string | undefined;

  // Worktree-backed patterns: check the clean base, create a per-run root, and keep the base commit for guards.
  let workspace: { baseDir: string; worktreesRoot: string } | null = null;
  let baseCommit = '';
  if (isWorktreePattern(params.pattern)) {
    const raw = host.workspace?.();
    if (!raw || 'error' in raw) {
      const message = raw && 'error' in raw ? raw.error : 'no workspace is available for worktree patterns';
      result = { pattern: params.pattern, apply: { status: 'guarded', code: 'base-changed', reason: message } };
      return finish(result, 'failed', message);
    }
    workspace = raw;
    const checked = await checkWorktreeBase(workspace.baseDir);
    if (!checked.ok) {
      result = { pattern: params.pattern, apply: { status: 'guarded', code: 'base-changed', reason: checked.error } };
      return finish(result, 'failed', checked.error);
    }
    baseCommit = checked.head;
    set({ baseCommit });
  }

  interface WorktreeRun {
    id: string;
    ok: boolean;
    stopped: boolean;
    text: string;
    error?: string;
    childId?: string;
    worktree?: RunWorktree;
  }

  let worktreeChain: Promise<unknown> = Promise.resolve();
  const nextWorktree = (id: string, label: string) => {
    const run = worktreeChain.then(() => createRunWorktree({
      baseDir: workspace!.baseDir, worktreesRoot: workspace!.worktreesRoot, runId: initial.runId, id, label, baseCommit,
    }));
    worktreeChain = run.then(() => undefined, () => undefined);
    return run;
  };

  const runWorktreeAgent = async (request: {
    id: string;
    role: 'attempt' | 'lane';
    label: string;
    detail?: string;
    model?: string;
    effort?: string;
    prompt: string;
  }): Promise<WorktreeRun> => {
    const created = await nextWorktree(request.id, request.label);
    if (!created.ok) {
      set({
        participants: [...current.participants, {
          id: request.id, role: request.role, label: request.label,
          ...(request.detail ? { detail: request.detail } : {}),
          preset: 'developer', model: request.model ?? null, state: 'failed',
          summary: `Worktree failed: ${oneLine(created.error, 140)}`,
        }],
      });
      return { id: request.id, ok: false, stopped: false, text: '', error: created.error };
    }
    const { worktree, branch } = created.worktree;
    set({
      participants: [...current.participants, {
        id: request.id, role: request.role, label: request.label,
        ...(request.detail ? { detail: request.detail } : {}),
        preset: 'developer', model: request.model ?? null, state: 'running', worktree, branch,
      }],
    });
    const outcome = await spawnWithRetry({
      id: request.id, role: request.role, label: request.label,
      ...(request.detail ? { detail: request.detail } : {}),
      preset: 'developer', model: request.model, effort: request.effort, prompt: request.prompt,
      cwd: worktree, worktree, branch,
    });
    const stopped = outcome.stopped === true || (!!signal?.aborted && !outcome.ok);
    const stateOf: ApproachParticipant['state'] = stopped ? 'stopped' : outcome.ok ? 'done' : 'failed';
    const summary = stateOf === 'done'
      ? (request.role === 'lane' ? oneLine(outcome.text, 140) || 'Done' : 'Working tree ready')
      : stateOf === 'stopped' ? 'Stopped' : oneLine(outcome.error ?? outcome.text ?? 'Failed', 140) || 'Failed';
    patchParticipant(request.id, {
      ...(outcome.childId ? { childId: outcome.childId } : {}),
      state: stateOf, summary,
      ...(outcome.costUsd != null ? { costUsd: outcome.costUsd } : {}),
      ...(outcome.tokensIn != null ? { tokensIn: outcome.tokensIn } : {}),
      ...(outcome.tokensOut != null ? { tokensOut: outcome.tokensOut } : {}),
    });
    return {
      id: request.id, ok: outcome.ok && !stopped, stopped, text: outcome.text,
      ...(outcome.childId ? { childId: outcome.childId } : {}),
      ...(outcome.error ? { error: outcome.error } : outcome.ok ? {} : { error: outcome.text }),
      worktree: created.worktree,
    };
  };

  const runWorktreeLimited = async (requests: Parameters<typeof runWorktreeAgent>[0][]): Promise<WorktreeRun[]> => {
    const results = new Array<WorktreeRun>(requests.length);
    let next = 0;
    const worker = async () => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= requests.length) return;
        results[index] = await runWorktreeAgent(requests[index]!);
      }
    };
    await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, requests.length) }, () => worker()));
    return results;
  };

  const captureRuns = async (runs: WorktreeRun[]): Promise<{ patches: Map<string, CapturedDiff>; failed: boolean }> => {
    const patches = new Map<string, CapturedDiff>();
    let failed = false;
    for (const run of runs) {
      if (!run.worktree) continue;
      const captured = await captureWorktreeDiff(run.worktree.worktree, baseCommit);
      const person = current.participants.find((entry) => entry.id === run.id);
      if (!captured.ok) {
        failed = true;
        if (person && person.state !== 'stopped') patchParticipant(run.id, { state: 'failed', summary: `Diff failed: ${oneLine(captured.error, 120)}` });
        continue;
      }
      patches.set(run.id, captured.diff);
      patchParticipant(run.id, { diff: captured.diff.stat });
    }
    return { patches, failed };
  };

  const cleanupWorktrees = async (): Promise<void> => {
    if (!workspace) return;
    for (const participant of current.participants) {
      if (!participant.worktree || !participant.branch) continue;
      try {
        await removeRunWorktree(workspace.baseDir, { worktree: participant.worktree, branch: participant.branch });
      } catch {
        // best effort: the run result already says the changes were applied
      }
      if (participant.childId) {
        try {
          await host.discard?.(participant.childId);
        } catch {
          // best effort
        }
      }
    }
    removeRunRoot(workspace.worktreesRoot);
  };

  const guardWorktree = (
    code: ApproachGuardCode,
    reason: string,
    finalResult: ApproachRunResult,
    finalState: ApproachRunTimelineItem['state'] = 'attention',
  ): ApproachRunOutcome => {
    const apply: ApproachApplyOutcome = { status: 'guarded', code, reason, ...(baseCommit ? { baseCommit } : {}) };
    result = { ...finalResult, apply };
    state = finalState;
    error = undefined;
    return finish(result, state, error);
  };

  if (params.pattern === 'builder-verifier') {
    const task = params.task;
    let builderSummary: string | undefined;
    let builderOk = true;
    if (task) {
      set({
        participants: [
          { id: 'builder', role: 'builder', label: 'Builder', preset: 'developer', model: params.model ?? null, state: 'running' },
        ],
      });
      const outcome = await spawnWithRetry({ id: 'builder', role: 'builder', label: 'Builder', preset: 'developer', model: params.model, effort: params.effort, prompt: builderPrompt(params) });
      const stopped = outcome.stopped === true || (!!signal?.aborted && !outcome.ok);
      const stateOf: ApproachParticipant['state'] = stopped ? 'stopped' : outcome.ok ? 'done' : 'failed';
      patchParticipant('builder', {
        ...(outcome.childId ? { childId: outcome.childId } : {}), state: stateOf,
        summary: stateOf === 'done' ? 'Done' : stateOf === 'stopped' ? 'Stopped' : oneLine(outcome.error ?? outcome.text, 140),
        ...(outcome.costUsd != null ? { costUsd: outcome.costUsd } : {}),
        ...(outcome.tokensIn != null ? { tokensIn: outcome.tokensIn } : {}),
        ...(outcome.tokensOut != null ? { tokensOut: outcome.tokensOut } : {}),
      });
      if (stopped) {
        result = { pattern: 'builder-verifier', verdict: 'UNKNOWN' };
        state = 'stopped';
        return finish(result, state, error);
      }
      builderOk = outcome.ok;
      builderSummary = outcome.text;
      if (!builderOk) {
        result = { pattern: 'builder-verifier', verdict: 'UNKNOWN', builderSummary: builderSummary || undefined, verifierReport: `The builder failed: ${oneLine(outcome.error ?? outcome.text, 400)}` };
        state = 'failed';
        error = oneLine(outcome.error ?? outcome.text ?? 'The builder failed.', 300);
        return finish(result, state, error);
      }
    }
    if (signal?.aborted) {
      result = { pattern: 'builder-verifier', verdict: 'UNKNOWN', ...(builderSummary ? { builderSummary } : {}) };
      return finish(result, 'stopped', error);
    }
    const verifier = await runParticipant({
      id: 'verifier', role: 'verifier', label: task ? 'Verifier' : 'Verifier (fresh context)', preset: 'code-reviewer',
      model: params.verifierModel, effort: params.effort, prompt: verifierPrompt(params, builderSummary),
    });
    const verdict = verifier.ok ? parseVerdict(verifier.text) : 'UNKNOWN';
    patchParticipant('verifier', { summary: verifier.ok ? verdict : 'Failed' });
    result = {
      pattern: 'builder-verifier', verdict,
      ...(builderSummary != null ? { builderSummary } : {}),
      verifierReport: verifier.text || (verifier.ok ? '' : 'The verifier failed before reporting.'),
      ...(params.files.length ? { files: params.files } : {}),
    };
    if (verifier.stopped || signal?.aborted) {
      state = 'stopped';
      error = 'Stopped before the verifier finished.';
    } else if (!verifier.ok) {
      state = 'failed';
      error = oneLine(verifier.text || 'The verifier failed.', 300);
    } else {
      state = 'done';
    }
  } else if (params.pattern === 'specialist-reviewers') {
    const requests = params.aspects.map((aspect, index) => ({
      id: `reviewer-${index + 1}`, role: 'reviewer' as const, label: aspectLabel(aspect), detail: aspect,
      preset: 'code-reviewer', model: params.model, effort: params.effort, prompt: reviewerPrompt(params, aspect),
    }));
    const ran = await runLimited(requests);
    const allFindings: ApproachFinding[] = [];
    const reviewers: Array<{ aspect: string; ok: boolean; count: number }> = [];
    for (let index = 0; index < requests.length; index += 1) {
      const outcome = ran[index]!;
      const aspect = requests[index]!.detail!;
      const findings = outcome.ok ? parseFindings(aspect, outcome.text) : [];
      allFindings.push(...findings);
      reviewers.push({ aspect, ok: outcome.ok, count: findings.length });
      if (outcome.ok) patchParticipant(requests[index]!.id, { summary: `${findings.length} finding${findings.length === 1 ? '' : 's'}` });
    }
    const findings = mergeFindings(allFindings);
    result = { pattern: 'specialist-reviewers', findings, reviewers };
    const anyOk = reviewers.some((reviewer) => reviewer.ok);
    if (signal?.aborted || ran.some((outcome) => outcome.stopped)) state = 'stopped';
    else if (!anyOk) {
      state = 'failed';
      error = 'Every reviewer failed.';
    } else state = 'done';
  } else if (params.pattern === 'best-of-n' && workspace) {
    const total = params.attempts ?? DEFAULT_ATTEMPTS;
    const requests = Array.from({ length: total }, (_, index) => ({
      id: `attempt-${index + 1}`, role: 'attempt' as const, label: `Attempt ${index + 1}`,
      model: params.model, effort: params.effort, prompt: attemptPrompt(params, index + 1, total),
    }));
    const ran = await runWorktreeLimited(requests);
    const captured = await captureRuns(ran);
    if (signal?.aborted || ran.some((run) => run.stopped) || current.participants.some((person) => person.state === 'stopped')) {
      return guardWorktree('stopped', 'Stopped before the attempts finished; nothing was applied and the attempt worktrees are kept.', { pattern: 'best-of-n' }, 'stopped');
    }
    // Run each attempt's deterministic eval in its own worktree now that its agent finished.
    const evalTargets = ran.filter((run) => run.ok && run.worktree);
    await Promise.all(evalTargets.map(async (run) => {
      if (signal?.aborted) return;
      const evaluated = await runEvalCommand(params.evalCommand!, run.worktree!.worktree, params.evalTimeoutMs ?? DEFAULT_EVAL_TIMEOUT_MS, signal);
      if (evaluated.status === 'stopped') patchParticipant(run.id, { eval: evaluated, state: 'stopped', summary: 'Stopped during eval' });
      else patchParticipant(run.id, { eval: evaluated, summary: evalSummary(evaluated) });
    }));
    if (signal?.aborted || current.participants.some((person) => person.state === 'stopped')) {
      return guardWorktree('stopped', 'Stopped before the eval finished; nothing was applied and the attempt worktrees are kept.', { pattern: 'best-of-n' }, 'stopped');
    }
    const failedPeople = current.participants.filter((person) => person.state === 'failed');
    if (failedPeople.length || captured.failed) {
      const names = failedPeople.map((person) => person.label).join(', ') || 'an attempt';
      return guardWorktree('participant-failed', `${names} did not finish cleanly; nothing was applied and all attempt worktrees are kept.`, { pattern: 'best-of-n' });
    }
    const unreliable = current.participants.filter((person) => person.eval?.status === 'timeout' || person.eval?.status === 'error');
    if (unreliable.length) {
      return guardWorktree('eval-unreliable', `The eval did not finish reliably in ${unreliable.map((person) => person.label).join(', ')}; nothing was applied and all attempt worktrees are kept.`, { pattern: 'best-of-n' });
    }
    const passed = current.participants.filter((person) => person.eval?.status === 'passed');
    if (passed.length === 0) {
      return guardWorktree('none-passed', 'No attempt passed its eval; nothing was applied and all attempt worktrees are kept.', { pattern: 'best-of-n' });
    }
    if (passed.length > 1) {
      return guardWorktree('tie', `${passed.map((person) => person.label).join(' and ')} all passed their eval (tie); nothing was applied and all attempt worktrees are kept.`, { pattern: 'best-of-n' });
    }
    const winner = passed[0]!;
    const baseCheck = await checkBaseUnchanged(workspace.baseDir, baseCommit);
    if (!baseCheck.ok) {
      return guardWorktree('base-changed', `${baseCheck.error}; nothing was applied and all attempt worktrees are kept.`, { pattern: 'best-of-n' });
    }
    const winnerPatch = captured.patches.get(winner.id);
    const appliedResult = await applyPatchToBase(workspace.baseDir, winnerPatch?.patch ?? '');
    if (!appliedResult.ok) {
      return guardWorktree('apply-failed', `Applying ${winner.label} to the base failed: ${appliedResult.error}; all attempt worktrees are kept.`, { pattern: 'best-of-n' });
    }
    const files = (winnerPatch?.stat.files ?? []).map((file) => file.path);
    patchParticipant(winner.id, { winner: true, summary: `Winner — ${evalSummary(winner.eval)}` });
    result = {
      pattern: 'best-of-n',
      apply: {
        status: 'applied', baseCommit, files,
        reason: `${winner.label} uniquely passed its eval and its changes were applied to the base working tree as uncommitted changes; all attempt worktrees were removed.`,
      },
    };
    state = 'done';
    await cleanupWorktrees();
  } else if (params.pattern === 'parallel-lanes' && workspace) {
    const requests = params.lanes.map((lane, index) => ({
      id: `lane-${index + 1}`, role: 'lane' as const, label: lane.name,
      detail: lane.area ?? (lane.files.length ? lane.files.join(', ') : undefined),
      model: params.model, effort: params.effort, prompt: lanePrompt(params, lane),
    }));
    const ran = await runWorktreeLimited(requests);
    const captured = await captureRuns(ran);
    if (signal?.aborted || ran.some((run) => run.stopped) || current.participants.some((person) => person.state === 'stopped')) {
      return guardWorktree('stopped', 'Stopped before the lanes finished; nothing was applied and the lane worktrees are kept.', { pattern: 'parallel-lanes' }, 'stopped');
    }
    const failedPeople = current.participants.filter((person) => person.state === 'failed');
    if (failedPeople.length || captured.failed) {
      const names = failedPeople.map((person) => person.label).join(', ') || 'a lane';
      return guardWorktree('participant-failed', `${names} did not finish cleanly; nothing was applied and all lane worktrees are kept.`, { pattern: 'parallel-lanes' });
    }
    const baseCheck = await checkBaseUnchanged(workspace.baseDir, baseCommit);
    if (!baseCheck.ok) {
      return guardWorktree('base-changed', `${baseCheck.error}; nothing was applied and all lane worktrees are kept.`, { pattern: 'parallel-lanes' });
    }
    const lanePatches = requests.map((request) => ({ label: request.label, patch: captured.patches.get(request.id)?.patch ?? '' }));
    const integrated = await integrateLanePatches({
      baseDir: workspace.baseDir, worktreesRoot: workspace.worktreesRoot, baseCommit, patches: lanePatches,
    });
    if (!integrated.ok) {
      return guardWorktree('conflict', `${integrated.error}; nothing was applied and all lane worktrees are kept.`, { pattern: 'parallel-lanes' });
    }
    const baseAgain = await checkBaseUnchanged(workspace.baseDir, baseCommit);
    if (!baseAgain.ok) {
      return guardWorktree('base-changed', `${baseAgain.error}; nothing was applied and all lane worktrees are kept.`, { pattern: 'parallel-lanes' });
    }
    const appliedResult = await applyPatchToBase(workspace.baseDir, integrated.patch);
    if (!appliedResult.ok) {
      return guardWorktree('apply-failed', `Applying the lanes to the base failed: ${appliedResult.error}; all lane worktrees are kept.`, { pattern: 'parallel-lanes' });
    }
    result = {
      pattern: 'parallel-lanes',
      apply: {
        status: 'applied', baseCommit, files: integrated.stat.files.map((file) => file.path),
        reason: `All ${requests.length} lanes succeeded and their changes were applied together to the base working tree as uncommitted changes; the lane worktrees were removed.`,
      },
    };
    state = 'done';
    await cleanupWorktrees();
  } else {
    // council-of-models
    const labels = params.models.map((_, index) => String.fromCharCode(65 + index));
    const proposals: ApproachProposal[] = [];
    for (let index = 0; index < params.models.length; index += 1) {
      if (signal?.aborted) break;
      const model = params.models[index]!;
      const outcome = await runParticipant({
        id: `proposer-${index + 1}`, role: 'proposer', label: `Proposer ${labels[index]}`,
        preset: 'explorer', model, effort: params.effort, prompt: proposerPrompt(params),
      });
      if (outcome.ok) {
        proposals.push({ label: labels[index]!, model, summary: oneLine(outcome.text, 220), text: outcome.text });
        patchParticipant(`proposer-${index + 1}`, { summary: 'Proposal ready' });
      }
    }
    // Labels stay consecutive even when a proposer failed, so voters only see the labels that exist.
    const votes: ApproachVote[] = [];
    let tally = tallyVotes([], proposals.map((proposal) => proposal.label));
    let recommendation: string | undefined;
    if (!signal?.aborted && proposals.length >= 1) {
      const allLabels = proposals.map((proposal) => proposal.label);
      if (proposals.length >= 2) {
        const voters = proposals.map((proposal, index) => ({
          id: `voter-${index + 1}`, role: 'voter' as const, label: `Voter ${index + 1}`,
          preset: 'explorer' as const, model: proposal.model, effort: params.effort, prompt: voterPrompt(params, proposals),
        }));
        const ran = await runLimited(voters);
        for (let index = 0; index < voters.length; index += 1) {
          const outcome = ran[index]!;
          const parsed = outcome.ok ? parseVote(allLabels, outcome.text) : null;
          const vote: ApproachVote = {
            voterLabel: voters[index]!.label, voterModel: voters[index]!.model ?? '', ok: !!parsed,
            ...(parsed?.winner ? { winner: parsed.winner } : {}),
            ...(parsed?.ranking ? { ranking: parsed.ranking } : {}),
            ...(parsed?.reason ? { reason: parsed.reason } : {}),
            raw: clip(outcome.text, 1500),
          };
          votes.push(vote);
          if (outcome.ok && !parsed) patchParticipant(voters[index]!.id, { summary: 'No valid vote' });
          else if (outcome.ok && parsed) patchParticipant(voters[index]!.id, { summary: parsed.winner ? `Votes ${parsed.winner}` : 'Voted' });
          else patchParticipant(voters[index]!.id, { summary: outcome.stopped ? 'Stopped' : oneLine(outcome.text || 'Failed', 140) || 'Failed' });
        }
        tally = tallyVotes(votes, allLabels);
      }
      recommendation = proposals.length === 1 ? proposals[0]!.label : recommendationOf(tally);
      if (!recommendation && proposals.length >= 2) {
        const best = tally[0]?.votes ? `Votes: ${tally.map((entry) => `${entry.label} ${entry.votes}`).join(', ')}` : 'No valid votes were cast.';
        recommendation = best;
      }
    }
    result = { pattern: 'council-of-models', proposals, votes, tally, ...(recommendation ? { recommendation } : {}) };
    if (signal?.aborted) state = 'stopped';
    else if (proposals.length === 0) {
      state = 'failed';
      error = 'No proposer produced a proposal.';
    } else if (proposals.length >= 2 && !votes.some((vote) => vote.ok)) {
      state = 'done';
    } else state = 'done';
  }

  return finish(result, state, error);

  function finish(finalResult: ApproachRunResult | undefined, finalState: ApproachRunTimelineItem['state'], finalError: string | undefined): ApproachRunOutcome {
    const endedAt = host.now();
    const finalItem: ApproachRunTimelineItem = withTotals({
      ...current,
      state: finalState === 'running' ? 'done' : finalState,
      endedAt,
      participants: current.participants.map((participant) => (participant.state === 'running' ? { ...participant, state: finalState === 'stopped' ? 'stopped' : 'failed' } : participant)),
      ...(finalResult ? { result: finalResult } : {}),
      ...(finalError ? { error: finalError } : {}),
    });
    current = finalItem;
    host.update(finalItem);
    return { item: finalItem, text: approachResultText(finalItem) };
  }
}

/** The tool result text: what the caller needs to act or synthesise its reply (bounded). */
export function approachResultText(item: ApproachRunTimelineItem): string {
  const runId = item.runId;
  const result = item.result;
  if (item.state === 'attention') {
    const reason = result?.apply?.reason ?? item.error ?? 'the run needs attention before its changes can be applied';
    return `Approach run ${runId} (${item.pattern}) NEEDS ATTENTION: nothing was applied to the base working tree. ${reason}\n${describeResult(item, result)}`;
  }
  if (item.state === 'stopped' || item.state === 'interrupted') {
    const partial = result ? `\n\nPartial results:\n${describeResult(item, result)}` : '';
    return `Approach run ${runId} (${item.pattern}) was ${item.state === 'stopped' ? 'stopped' : 'interrupted'} before it finished; nothing was applied${isWorktreePattern(item.pattern) ? ' and the attempt/lane worktrees are kept' : ''}; partial results are kept on the run card.${partial}`;
  }
  if (item.state === 'failed') {
    const partial = result && (result.verifierReport || result.proposals?.length || result.findings?.length || isWorktreePattern(item.pattern)) ? `\n${describeResult(item, result)}` : '';
    return `Approach run ${runId} (${item.pattern}) failed: ${item.error ?? 'one or more participants failed'}${partial}`;
  }
  return `Approach run ${runId} (${item.pattern}) finished.\n${describeResult(item, result)}`;
}

function describeResult(item: ApproachRunTimelineItem, result: ApproachRunResult | undefined): string {
  if (!result) return '(no result)';
  if (result.pattern === 'best-of-n' || result.pattern === 'parallel-lanes') {
    const apply = result.apply;
    const lines: string[] = [];
    if (apply) {
      lines.push(`Apply: ${apply.status}${apply.code ? ` (${apply.code})` : ''}${apply.reason ? ` — ${apply.reason}` : ''}`);
      if (apply.baseCommit) lines.push(`Base commit: ${apply.baseCommit}`);
      if (apply.files?.length) lines.push(`Files applied: ${apply.files.join(', ')}`);
    }
    for (const participant of item.participants) {
      const bits = [`${participant.label}: ${participant.state}`];
      if (participant.detail) bits.push(participant.detail);
      if (participant.model) bits.push(participant.model);
      if (participant.diff) {
        const files = participant.diff.files.length ? ` (${participant.diff.files.map((file) => file.path).join(', ')})` : '';
        bits.push(`diff +${participant.diff.added} -${participant.diff.removed}${files}`);
      }
      if (participant.eval) {
        const exit = participant.eval.exitCode !== undefined ? ` exit ${participant.eval.exitCode}` : '';
        bits.push(`eval ${participant.eval.status}${exit} [${participant.eval.command}]${participant.eval.output ? `: ${clip(participant.eval.output, 1200)}` : ''}`);
      }
      if (participant.winner) bits.push('WINNER');
      if (participant.worktree && apply?.status === 'guarded') bits.push(`kept worktree ${participant.worktree} (branch ${participant.branch ?? '?'})`);
      if (participant.summary && !participant.eval) bits.push(participant.summary);
      lines.push(`- ${bits.join(' · ')}`);
    }
    if (apply?.status === 'guarded' && item.participants.some((participant) => participant.worktree)) {
      lines.push('Nothing was applied to the base working tree; the attempt/lane worktrees and branches are kept for the user/agent to resolve (do not discard them automatically).');
    }
    return lines.join('\n');
  }
  const failed = item.participants.filter((participant) => participant.state === 'failed' || participant.state === 'stopped');
  const failures = failed.length ? `\nParticipants not completing: ${failed.map((participant) => `${participant.label} (${participant.state}${participant.summary ? `: ${participant.summary}` : ''})`).join('; ')}` : '';
  if (result.pattern === 'builder-verifier') {
    return [
      `Verdict: ${result.verdict ?? 'UNKNOWN'}`,
      result.builderSummary ? `Builder reported:\n${clip(result.builderSummary, 4000)}` : 'Builder: (none; work already done)',
      `Verifier report:\n${clip(result.verifierReport ?? '', 8000) || '(no report)'}`,
      failures,
    ].filter(Boolean).join('\n');
  }
  if (result.pattern === 'specialist-reviewers') {
    const findings = result.findings ?? [];
    const lines = findings.length === 0 ? ['No findings.'] : findings.map((finding, index) => `${index + 1}. [${finding.severity}] ${finding.aspect}${finding.location ? ` · ${finding.location}` : ''} — ${finding.problem}${finding.fix ? ` — fix: ${finding.fix}` : ''}`);
    const status = (result.reviewers ?? []).map((reviewer) => `${reviewer.aspect}: ${reviewer.ok ? `${reviewer.count} finding${reviewer.count === 1 ? '' : 's'}` : 'failed'}`).join('; ');
    return [`Findings (${findings.length}), ordered by severity:`, ...lines, `Reviewers: ${status}`, failures].filter(Boolean).join('\n');
  }
  const proposals = result.proposals ?? [];
  const lines = proposals.map((proposal) => `[${proposal.label}] ${proposal.model}\n${clip(proposal.text, 6000)}`);
  const votes = (result.votes ?? []).map((vote) => `- ${vote.voterLabel} (${vote.voterModel}): ${vote.ok ? `votes ${vote.winner}${vote.reason ? ` — ${vote.reason}` : ''}` : 'no valid vote'}`);
  const tally = (result.tally ?? []).map((entry) => `${entry.label}: ${entry.votes}`).join(', ');
  return [
    `Proposals (${proposals.length}):`,
    ...lines,
    `Anonymous vote tally: ${tally || '(no votes)'}`,
    ...votes,
    result.recommendation ? `Recommendation: ${result.recommendation}` : 'Recommendation: none',
    failures,
  ].filter(Boolean).join('\n');
}
