import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { removeTempDir } from './tmp.js';

export const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const TOKEN = 'integration-token';

export interface Harness {
  base: string;
  token: string;
  dataDir: string;
  workspace: string;
  api: <T>(method: string, url: string, body?: unknown) => Promise<T>;
  waitFor: <T>(probe: () => Promise<T | null | undefined>, timeoutMs?: number) => Promise<T>;
  /** `keep` leaves the data folder and workspace for a restarted engine (see `startEngine` options). */
  stop: (options?: { keep?: boolean }) => Promise<void>;
}

export interface HarnessOptions {
  headless?: boolean;
  /** Reuse a stopped engine's folders to test what a restart sees. */
  dataDir?: string;
  workspace?: string;
  /** Extra environment for the engine process (it overrides the harness defaults, e.g. HOWLNESS_FAKE_MODEL). */
  env?: Record<string, string>;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Boots the real engine on a port with the deterministic mock provider, in a
 * throwaway data dir, and gives tests a tiny HTTP client.
 */
export async function startEngine(port: number, options: HarnessOptions = {}): Promise<Harness> {
  const tempRoot = path.join(repoRoot, '.test-tmp');
  fs.mkdirSync(tempRoot, { recursive: true });
  const dataDir = options.dataDir ?? fs.mkdtempSync(path.join(tempRoot, `engine-${port}-`));
  const workspace = options.workspace ?? fs.mkdtempSync(path.join(tempRoot, `ws-${port}-`));
  if (!options.workspace) fs.writeFileSync(path.join(workspace, 'README.md'), '# demo\n');
  const base = `http://127.0.0.1:${port}`;
  const entry = process.env.HOWLNESS_ENGINE_ENTRY;
  const engineArgs = entry
    ? [entry]
    : [path.join(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(repoRoot, 'apps', 'engine', 'src', 'main.ts')];
  if (options.headless) engineArgs.push('--headless');
  const env = { ...process.env };
  delete env.HOWLNESS_SHIPPED_HOOKS;
  const child = spawn(process.execPath, engineArgs, {
    cwd: repoRoot,
    windowsHide: true,
    env: {
      ...env,
      HOWLNESS_FAKE_MODEL: '1',
      HOWLNESS_PORT: String(port),
      HOWLNESS_TOKEN: TOKEN,
      HOWLNESS_DATA_DIR: dataDir,
      ...options.env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stderrLines: string[] = [];
  let exit: { code: number | null; signal: string | null } | null = null;
  child.on('exit', (code, signal) => {
    exit = { code, signal };
  });
  child.stderr?.on('data', (chunk) => {
    const text = String(chunk);
    stderrLines.push(text);
    if (stderrLines.length > 40) stderrLines.shift();
    process.stderr.write(chunk);
  });

  const api = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${base}${url}`, {
      method,
      // No keep-alive: tests run git synchronously, which freezes this process past the engine's 5 s keep-alive, and the
      // next request then reuses a connection the engine already closed (ECONNRESET, "fetch failed").
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', connection: 'close' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) throw new Error(`${method} ${url} → ${response.status}: ${data?.error ?? text}`);
    return data as T;
  };

  const waitFor = async <T>(probe: () => Promise<T | null | undefined>, timeoutMs = 60_000): Promise<T> => {
    // Generous on purpose: a wait that succeeds returns at once, and a loaded CI runner can take over 30 s.
    const deadline = Date.now() + timeoutMs;
    let lastError: unknown = null;
    while (Date.now() < deadline) {
      try {
        const value = await probe();
        if (value) return value;
      } catch (error) {
        // Polling a just-booted engine can hit a transient connection reset on a
        // busy machine; keep polling and only surface the last error at the end.
        lastError = error;
      }
      await sleep(150);
    }
    const detail = lastError instanceof Error ? `: ${lastError.message}` : '';
    throw new Error(`timed out waiting for the engine${detail}`);
  };

  const started = Date.now();
  let ready = false;
  while (Date.now() - started < 60_000) {
    if (exit) {
      throw new Error(`engine exited before it was ready (code ${exit.code}):\n${stderrLines.join('')}`);
    }
    try {
      const response = await fetch(base + (options.headless ? '/v1/status' : '/api/health'), { headers: { authorization: `Bearer ${TOKEN}` } });
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      // not up yet
    }
    await sleep(200);
  }
  if (!ready) {
    child.kill();
    throw new Error(`engine did not become ready on port ${port}:\n${stderrLines.join('')}`);
  }

  return {
    base,
    token: TOKEN,
    dataDir,
    workspace,
    api,
    waitFor,
    stop: async (stopOptions: { keep?: boolean } = {}) => {
      // Wait for the process to exit, so a restarted engine never opens the same
      // data folder while this one is still writing it.
      const ended = new Promise<void>((resolve) => {
        if (exit) resolve();
        else child.once('exit', () => resolve());
      });
      child.kill();
      await Promise.race([ended, sleep(8_000)]);
      if (stopOptions.keep) return;
      // The engine may still be writing while it exits: retry instead of failing the suite on ENOTEMPTY/EBUSY.
      removeTempDir(dataDir);
      removeTempDir(workspace);
    },
  };
}

/** Poll a session's chat until a timeline item matches. */
export interface TimelineLike {
  id?: string;
  kind: string;
  text?: string;
  /** The page's own id for a prompt, echoed back for the optimistic row it replaces. */
  clientId?: string;
  quotes?: string[];
  attachments?: Array<{ id?: string; name: string; kind?: string; number?: number }>;
  name?: string;
  resultText?: string;
  ok?: boolean;
  images?: Array<{ id: string; name: string }>;
  /** What a reply's request ran with, and what it cost: the thread's "what this ran with" panel reads them. */
  settings?: { model?: string | null; thinking?: string | null; contextLimit?: number | null; contextTier?: string | null; mode?: string | null; presetName?: string | null; skills?: string[]; approvals?: string | null };
  usage?: { costUsd?: number; credits?: number; tokensIn?: number; tokensOut?: number };
  steps?: Array<{ label: string; prompt: string; kind?: string }>;
  question?: { id: string; question: string; answeredAt?: string | null; dismissedAt?: string | null; answer?: string | null };
  sessionIds?: string[];
  note?: string;
  from?: string;
  sender?: { sessionId: string; title: string } | null;
}

export async function waitForItem(
  harness: Harness,
  sessionId: string,
  predicate: (item: TimelineLike) => boolean,
  timeoutMs = 30_000,
): Promise<TimelineLike> {
  return harness.waitFor(async () => {
    const chat = await harness.api<{ items: TimelineLike[] }>('GET', `/api/sessions/${sessionId}/chat`);
    return chat.items.find(predicate) ?? null;
  }, timeoutMs);
}
