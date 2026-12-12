import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EngineSupervisor } from './engine';
import type { EngineInfo, LaunchSpec } from './logic';
import { PROCESS_TIMEOUT_MS, waitFor, waitForEvent } from './waitFor';

// Every case here boots a real child process: seconds on a busy machine, not the 5 s default in vitest.config.ts.
vi.setConfig({ testTimeout: PROCESS_TIMEOUT_MS + 30_000, hookTimeout: PROCESS_TIMEOUT_MS });

const dirs: string[] = [];
const supervisors: EngineSupervisor[] = [];

function script(body: string): LaunchSpec {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-engine-'));
  dirs.push(dir);
  const file = path.join(dir, 'fake-engine.cjs');
  fs.writeFileSync(file, body);
  return { command: process.execPath, args: [file], cwd: dir, env: { ...process.env } };
}

const READY = (port: number) => `
  console.log('starting up');
  console.error('a warning on stderr');
  console.log('HOWLNESS_READY ' + JSON.stringify({ port: ${port}, token: 't' + process.pid, dataDir: '/d', version: '0.1.0', node: process.version }));
  setInterval(() => {}, 1000);
`;

function make(specs: LaunchSpec[] | (() => LaunchSpec), options: { readyTimeoutMs?: number; infoTimeoutMs?: number } = {}): { supervisor: EngineSupervisor; logs: string[] } {
  const logs: string[] = [];
  let index = 0;
  const supervisor = new EngineSupervisor({
    launch: typeof specs === 'function' ? specs : () => specs[Math.min(index++, specs.length - 1)]!,
    log: (line) => logs.push(line),
    ...options,
  });
  supervisors.push(supervisor);
  return { supervisor, logs };
}

const alive = (pid: number | undefined): boolean => {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

afterEach(async () => {
  for (const supervisor of supervisors.splice(0)) supervisor.stop();
  for (const dir of dirs.splice(0)) await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
}, 20_000);

describe('the engine supervisor', () => {
  it('waits for the READY line and keeps the rest of the output', async () => {
    const { supervisor, logs } = make([script(READY(4101))]);
    const info = await supervisor.boot();
    expect(info.port).toBe(4101);
    expect(info.token).toMatch(/^t\d+$/);
    expect(supervisor.current).toEqual(info);
    expect(alive(supervisor.pid)).toBe(true);
    expect(logs).toContain('starting up');
    await waitFor(() => logs.includes('a warning on stderr'), { what: 'the fake engine to write its stderr warning' });
  });

  it('emits ready for every boot and replaces the process on restart', async () => {
    const { supervisor } = make([script(READY(4102)), script(READY(4103))]);
    const seen: EngineInfo[] = [];
    supervisor.on('ready', (info: EngineInfo) => seen.push(info));
    const first = await supervisor.boot();
    const firstPid = supervisor.pid;
    const second = await supervisor.boot();
    expect(seen.map((info) => info.port)).toEqual([4102, 4103]);
    expect(second.token).not.toBe(first.token);
    expect(supervisor.pid).not.toBe(firstPid);
    await waitFor(() => !alive(firstPid), { what: `the first engine (pid ${firstPid}) to exit` });
    expect(alive(supervisor.pid)).toBe(true);
  });

  it('hands a late caller the info as soon as the boot finishes', async () => {
    const delayed = script(`setTimeout(() => { ${READY(4104)} }, 300);`);
    const { supervisor } = make([delayed]);
    const booting = supervisor.boot();
    const early = supervisor.engineInfo();
    expect((await early).port).toBe(4104);
    await booting;
    expect((await supervisor.engineInfo()).port).toBe(4104);
  });

  it('does not time out an info request while the default boot is still starting', async () => {
    const { supervisor } = make([script(READY(4106))]);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const booting = supervisor.boot();
      const outcome = supervisor.engineInfo().then(
        (info) => ({ port: info.port }),
        (error: Error) => ({ error: error.message }),
      );
      vi.advanceTimersByTime(30_001);
      await booting;
      expect(await outcome).toEqual({ port: 4106 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports why the engine died before it was ready', async () => {
    const { supervisor } = make([script("console.error('Cannot find module x'); process.exit(3);")]);
    await expect(supervisor.boot()).rejects.toThrow(/exited before it was ready \(code 3\)[\s\S]*Cannot find module x/);
    expect(supervisor.current).toBeNull();
    expect(supervisor.lastError).toMatch(/exited before it was ready/);
  });

  it('gives up when the engine never says it is ready', async () => {
    const { supervisor } = make([script('setInterval(() => {}, 1000);')], { readyTimeoutMs: 300 });
    await expect(supervisor.boot()).rejects.toThrow(/did not become ready in time/);
    expect(supervisor.current).toBeNull();
    expect(supervisor.pid).toBeUndefined();
  });

  it('rejects a READY line it cannot parse', async () => {
    const { supervisor } = make([script("console.log('HOWLNESS_READY {broken'); setInterval(() => {}, 1000);")]);
    await expect(supervisor.boot()).rejects.toThrow(/bad READY line/);
  });

  it('turns a launch problem (such as a Node that is too old) into a readable failure', async () => {
    const { supervisor } = make(() => { throw new Error('Node.js 22.19.0 or newer is required.'); });
    await expect(supervisor.boot()).rejects.toThrow('Node.js 22.19.0 or newer is required.');
    await expect(supervisor.engineInfo()).rejects.toThrow(/Node\.js 22\.19\.0/);
  });

  it('reports a background failure through the failed event', async () => {
    const { supervisor } = make([script('process.exit(1)')]);
    const failed = waitForEvent<string>(supervisor, 'failed', { what: 'the failed event of an engine that exits before it is ready' });
    const booting = supervisor.bootInBackground();
    expect(await failed).toMatch(/exited before it was ready/);
    await booting;
    expect(supervisor.current).toBeNull();
    expect(supervisor.lastError).toMatch(/exited before it was ready/);
  });

  it('does not report a stopped background boot as a failure', async () => {
    const { supervisor } = make([script('setInterval(() => {}, 1000);')], { readyTimeoutMs: 5_000 });
    const stopped: string[] = [];
    supervisor.on('failed', (message: string) => stopped.push(message));
    const booting = supervisor.bootInBackground();
    supervisor.stop();
    // The boot settles only once the stopped child exited, which is after the point a failure would have been emitted.
    await booting;
    expect(stopped).toEqual([]);
    expect(supervisor.current).toBeNull();
    expect(supervisor.pid).toBeUndefined();
    expect(supervisor.lastError).toBeNull();
  });

  it('kills the engine on stop', async () => {
    const { supervisor } = make([script(READY(4105))]);
    await supervisor.boot();
    const pid = supervisor.pid;
    supervisor.stop();
    expect(supervisor.current).toBeNull();
    await waitFor(() => !alive(pid), { what: `the engine (pid ${pid}) to exit after stop()` });
  });
});
