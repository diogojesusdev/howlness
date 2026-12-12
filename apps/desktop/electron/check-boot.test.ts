import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkBoot } from './check-boot';
import { PROCESS_TIMEOUT_MS } from './waitFor';

// Each case starts a real child process, so it needs more than the 5 s default in vitest.config.ts.
vi.setConfig({ testTimeout: PROCESS_TIMEOUT_MS + 30_000, hookTimeout: PROCESS_TIMEOUT_MS });

const dirs: string[] = [];
function script(source: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-check-boot-'));
  dirs.push(dir);
  const file = path.join(dir, 'engine.mjs');
  fs.writeFileSync(file, source);
  return () => ({ command: process.execPath, args: [file], cwd: dir, env: { ...process.env } });
}
afterEach(async () => {
  // A child that was killed a moment ago can still hold its folder on Windows; retrying beats a test failing on EBUSY.
  for (const dir of dirs.splice(0)) await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
});

describe('checkBoot', () => {
  it('passes when the engine prints its READY line', async () => {
    const launch = script(`console.log('HOWLNESS_READY ' + JSON.stringify({ port: 1, token: 't', version: '9.9.9' })); setInterval(() => {}, 1000);`);
    expect(await checkBoot(launch, PROCESS_TIMEOUT_MS)).toEqual({ ok: true, message: 'engine ready (version 9.9.9)' });
  });

  it('fails with the engine output when it exits first', async () => {
    const launch = script(`console.error('boom: missing dependency'); process.exit(3);`);
    const result = await checkBoot(launch, PROCESS_TIMEOUT_MS);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('boom: missing dependency');
  });

  it('fails when the engine never becomes ready', async () => {
    const launch = script('setInterval(() => {}, 1000);');
    const result = await checkBoot(launch, 400);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('did not become ready');
  });
});
