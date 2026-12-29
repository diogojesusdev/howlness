import path from 'node:path';
import { BUILTIN_CHECKS, type SessionSummary } from '@howlness/protocol';
import { exec } from '../exec.js';
import { repoStatus } from '../git.js';
import type { CheckTarget } from './catalog.js';
import type { CheckRunPlan } from './run.js';

export { builtinCheckSpecs, builtinCheckPrompt, CHECK_ANSWER_FORMAT, DEFAULT_TARGET, type CheckSpec, type CheckTarget } from './catalog.js';
export { parseCheckAnswer, type CheckAnswer } from './report.js';
export { executeCheckRun, initialEntries, MAX_PARALLEL_CHECKS, type CheckRunHost, type CheckRunItem, type CheckRunPlan, type CheckSpawnOutcome, type SavedReport } from './run.js';

/** What `run_checks` was asked, cleaned. */
export interface RunChecksInput extends CheckTarget {
  /** Check ids or names, as given (legacy names allowed). */
  checks: string[];
  /** An OpenSpec change to check, when the caller is not in one. */
  change?: string;
}

const MAX_CHECKS = 12;
const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);

/** The tool's raw arguments as a run input; `checks` may be an array or one comma-separated string. */
export function parseRunChecksInput(raw: unknown): RunChecksInput {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const listed = Array.isArray(input.checks) ? input.checks : typeof input.checks === 'string' ? input.checks.split(',') : [];
  const checks = [...new Set(listed.map((name) => String(name ?? '').trim()).filter(Boolean))].slice(0, MAX_CHECKS);
  const files = Array.isArray(input.files) ? input.files.map((file) => String(file ?? '').trim()).filter(Boolean).slice(0, 200) : [];
  const target = text(input.target, 500);
  const notes = text(input.notes, 20_000);
  const change = text(input.change, 200);
  return { checks, files, ...(target ? { target } : {}), ...(notes ? { notes } : {}), ...(change ? { change } : {}) };
}

/** The checks a run can take, for a refusal or the tool description. */
export const builtinCheckList = (): string => BUILTIN_CHECKS.map((check) => `${check.id} (${check.name})`).join(', ');

/**
 * A feature that runs checks its own way for some sessions (OpenSpec: its change's checks, its stage prompts, the
 * report in the change's review folder). `prepare` returns null for a session it does not own, and the built-in
 * checks run instead.
 */
export interface CheckProvider {
  prepare(session: SessionSummary, input: RunChecksInput): Promise<(CheckRunPlan & { unknown: string[]; cwd?: string }) | { error: string } | null>;
}

/** Where the code stood, for the report's header: `howlness @ a1b2c3d + 2 uncommitted files, branch main`. */
export async function gitProvenance(dir: string | null | undefined): Promise<string[]> {
  if (!dir) return [];
  const head = await exec('git', ['rev-parse', '--short', 'HEAD'], { cwd: dir }).catch(() => null);
  const name = path.basename(dir);
  if (!head || head.code !== 0 || !head.stdout.trim()) return [`${name} (not a git repository)`];
  const status = await repoStatus(dir, { fresh: true }).catch(() => null);
  const changed = status?.changed ?? 0;
  return [`${name} @ ${head.stdout.trim()}${changed ? ` + ${changed} uncommitted file${changed === 1 ? '' : 's'}` : ''}${status?.branch ? `, branch ${status.branch}` : ''}`];
}
