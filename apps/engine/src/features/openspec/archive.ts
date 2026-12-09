import type { OpenSpecSchemaInfo, QuickArchiveResult, Scope } from '@howlness/protocol';
import type { ExecOptions, ExecResult } from '../../exec.js';
import { extractJson } from './cli.js';
import type { StageRunner } from './runner.js';

/**
 * Quick archive (Phase 4.9): `openspec archive <change> --json -y`, offered
 * next to the agent Archive stage, which stays the default (the CLI's spec
 * merge is in maintenance mode). It follows the Archive stage's rules exactly:
 * refused while any other session of the change runs or waits for the user
 * (`actionClashes`: the folder moves away under them) and while the Archive
 * gate is closed (verify.md, or every task done).
 */

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const CHANGE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ARCHIVE_TIMEOUT = 120_000;

export const archiveArgs = (change: string): string[] => {
  if (!CHANGE.test(change)) throw fail('Invalid change name');
  return ['archive', change, '--json', '-y'];
};

/** What the CLI said, as one line for the user: its JSON message or error, else the last lines it printed. */
export function archiveMessage(ran: ExecResult): string {
  const json = extractJson(ran.stdout) as Record<string, unknown> | null;
  const pick = (key: string) => (json && typeof json[key] === 'string' ? (json[key] as string) : null);
  return (pick('message') ?? pick('error') ?? `${ran.stdout}\n${ran.stderr}`.trim().split(/\r?\n/).slice(-6).join('\n')).slice(0, 2000);
}

export async function quickArchive(
  deps: { runner: Pick<StageRunner, 'detail'>; cli: { exec(args: string[], options?: ExecOptions): Promise<ExecResult | null> } },
  scope: Scope,
  root: string,
  schema: OpenSpecSchemaInfo,
  id: unknown,
): Promise<QuickArchiveResult> {
  const detail = await deps.runner.detail(scope, root, schema, id);
  if (detail.archived) throw fail('The change is already archived.', 409);
  const archive = detail.actions.find((action) => action.name === 'Archive');
  if (!archive?.enabled) {
    const why = archive?.running ? 'an Archive session is already running' : archive?.waitText ?? 'not available yet';
    throw fail(`Quick archive cannot run: ${why}.`, 409);
  }
  const ran = await deps.cli.exec(archiveArgs(detail.name), { cwd: root, timeoutMs: ARCHIVE_TIMEOUT });
  if (!ran) return { ok: false, change: detail.name, output: '', error: 'The OpenSpec CLI was not found. Use the Archive stage, or install the CLI.' };
  const output = archiveMessage(ran);
  if (ran.code !== 0) return { ok: false, change: detail.name, output, error: ran.killed ? 'openspec archive timed out' : output || `openspec archive failed (exit ${ran.code})` };
  return { ok: true, change: detail.name, output, error: null };
}
