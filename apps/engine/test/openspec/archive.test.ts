import { describe, expect, it } from 'vitest';
import type { ChangeDetail, OpenSpecSchemaInfo, Scope, StageAction } from '@howlness/protocol';
import type { ExecOptions, ExecResult } from '../../src/exec.js';
import { archiveArgs, archiveMessage, quickArchive } from '../../src/features/openspec/archive.js';

const scope = { id: 'scope_a' } as Scope;
const schema = {} as OpenSpecSchemaInfo;
const ROOT = 'C:/stores/main';

const archiveAction = (extra: Partial<StageAction> = {}): StageAction => ({
  name: 'Archive', step: 'Archive', kind: 'run', icon: null, enabled: true, waitText: null, running: null, lastRun: null, followUp: null, ...extra,
});

const detailWith = (actions: StageAction[], extra: Partial<ChangeDetail> = {}) => ({ name: 'harden-auth', archived: false, actions, ...extra }) as ChangeDetail;

/** A fake runner and CLI: the runner returns `detail`, the CLI answers with `ran` and records each call. */
function setup(detail: ChangeDetail, ran: ExecResult | null = { code: 0, stdout: '{"message":"Change archived"}', stderr: '' }) {
  const asked: unknown[] = [];
  const calls: Array<{ args: string[]; options?: ExecOptions }> = [];
  const deps = {
    runner: { detail: async (_scope: Scope, _root: string, _schema: OpenSpecSchemaInfo, id: unknown) => { asked.push(id); return detail; } },
    cli: { exec: async (args: string[], options?: ExecOptions) => { calls.push({ args, options }); return ran; } },
  };
  return { deps, asked, calls };
}

const refusal = (promise: Promise<unknown>) => promise.then(() => null, (error: { status?: number; message: string }) => ({ status: error.status, message: error.message }));

describe('archiveArgs and archiveMessage', () => {
  it('builds the archive command for a valid change name only', () => {
    expect(archiveArgs('harden-auth')).toEqual(['archive', 'harden-auth', '--json', '-y']);
    for (const bad of ['', '../x', '-rf', 'a b', 'x;y']) expect(() => archiveArgs(bad), bad).toThrow('Invalid change name');
  });

  it('prefers the JSON message, then the JSON error, then the last lines printed', () => {
    expect(archiveMessage({ code: 0, stdout: 'banner\n{"message":"Archived harden-auth","error":"x"}', stderr: '' })).toBe('Archived harden-auth');
    expect(archiveMessage({ code: 1, stdout: '{"error":"Change not found"}', stderr: 'warn' })).toBe('Change not found');
    const lines = Array.from({ length: 8 }, (_, index) => `line ${index + 1}`).join('\n');
    expect(archiveMessage({ code: 1, stdout: lines, stderr: 'oops' })).toBe('line 4\nline 5\nline 6\nline 7\nline 8\noops');
    expect(archiveMessage({ code: 1, stdout: '{"message":3}', stderr: '' })).toBe('{"message":3}');
  });
});

describe('quickArchive', () => {
  it('refuses while the Archive action is disabled, with its wait text', async () => {
    const { deps, calls } = setup(detailWith([archiveAction({ enabled: false, waitText: 'waits until Verify is complete' })]));
    expect(await refusal(quickArchive(deps, scope, ROOT, schema, 'harden-auth'))).toEqual({ status: 409, message: 'Quick archive cannot run: waits until Verify is complete.' });
    expect(calls).toEqual([]);
  });

  it('refuses while an Archive session runs, once archived, and without an Archive action', async () => {
    const running = setup(detailWith([archiveAction({ enabled: false, waitText: 'Archive is already running', running: { sessionId: 'a1', state: 'running' } })]));
    expect(await refusal(quickArchive(running.deps, scope, ROOT, schema, 'harden-auth'))).toEqual({ status: 409, message: 'Quick archive cannot run: an Archive session is already running.' });
    const archived = setup(detailWith([archiveAction({ enabled: false, waitText: 'the change is archived' })], { archived: true }));
    expect(await refusal(quickArchive(archived.deps, scope, ROOT, schema, 'harden-auth'))).toEqual({ status: 409, message: 'The change is already archived.' });
    const none = setup(detailWith([]));
    expect(await refusal(quickArchive(none.deps, scope, ROOT, schema, 'harden-auth'))).toEqual({ status: 409, message: 'Quick archive cannot run: not available yet.' });
    expect([...running.calls, ...archived.calls, ...none.calls]).toEqual([]);
  });

  it('runs `openspec archive` in the root when the Archive gate is open', async () => {
    const { deps, asked, calls } = setup(detailWith([archiveAction()]));
    expect(await quickArchive(deps, scope, ROOT, schema, 'harden-auth')).toEqual({ ok: true, change: 'harden-auth', output: 'Change archived', error: null });
    expect(asked).toEqual(['harden-auth']);
    expect(calls).toEqual([{ args: ['archive', 'harden-auth', '--json', '-y'], options: { cwd: ROOT, timeoutMs: 120_000 } }]);
  });

  it('reports a missing CLI, a failure and a timeout', async () => {
    const missing = setup(detailWith([archiveAction()]), null);
    expect(await quickArchive(missing.deps, scope, ROOT, schema, 'harden-auth')).toEqual({
      ok: false, change: 'harden-auth', output: '', error: 'The OpenSpec CLI was not found. Use the Archive stage, or install the CLI.',
    });
    const failed = setup(detailWith([archiveAction()]), { code: 1, stdout: '{"error":"Delta conflicts with the main spec"}', stderr: '' });
    expect(await quickArchive(failed.deps, scope, ROOT, schema, 'harden-auth')).toEqual({
      ok: false, change: 'harden-auth', output: 'Delta conflicts with the main spec', error: 'Delta conflicts with the main spec',
    });
    const silent = setup(detailWith([archiveAction()]), { code: 3, stdout: '', stderr: '' });
    expect((await quickArchive(silent.deps, scope, ROOT, schema, 'harden-auth')).error).toBe('openspec archive failed (exit 3)');
    const slow = setup(detailWith([archiveAction()]), { code: -1, stdout: 'working', stderr: '', killed: true });
    expect(await quickArchive(slow.deps, scope, ROOT, schema, 'harden-auth')).toMatchObject({ ok: false, output: 'working', error: 'openspec archive timed out' });
  });
});
