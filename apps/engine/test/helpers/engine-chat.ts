import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import { startEngine, waitForItem, type Harness, type TimelineLike } from './engine.js';

// The Copilot backend tests run against a deterministic ACP server instead of
// the real CLI, so the suite stays offline and needs no Copilot licence.
process.env.HOWLNESS_COPILOT_ACP_ENTRY = path.resolve(import.meta.dirname, 'fake-copilot-acp.mjs');
process.env.HOWLNESS_COPILOT_VERSION = '1.0.115';

/**
 * What the engine-*.integration.test.ts files share: one booted engine per file (vitest gives each file its own copy
 * of this module) and small helpers over its HTTP API. PI's import alone costs several seconds, so every extra boot is
 * expensive: add a test to the file it fits, and split a file only when it becomes the slowest of the suite again,
 * since files run in parallel and the tests inside one do not.
 */
export let harness: Harness;
export let scopeId = '';

export async function createSession(prompt: string, extra: Record<string, unknown> = {}, scope = scopeId): Promise<{ id: string; branch?: string | null; worktree?: string | null }> {
  return harness.api('POST', `/api/scopes/${scope}/sessions`, { prompt, title: prompt.slice(0, 40), ...extra });
}

/** A workspace of its own: a workspace has one Workspace Master, so tests that drive one each need a workspace. */
export async function createScope(name: string): Promise<string> {
  const dir = path.join(harness.workspace, name);
  fs.mkdirSync(dir, { recursive: true });
  return (await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: dir })).id;
}

/** Opens the workspace's Workspace Master and gives it its first message. */
export async function createWorkspaceMaster(prompt: string, scope: string): Promise<{ id: string }> {
  const { session } = await harness.api<{ session: { id: string } }>('POST', `/api/scopes/${scope}/workspace-master`, {});
  await harness.api('POST', `/api/sessions/${session.id}/message`, { text: prompt });
  return session;
}

export async function chat(id: string): Promise<{
  items: TimelineLike[];
  metrics: { costUsd: number; contextTokens: number; contextWindow: number | null };
  questions: Array<{
    id: string;
    question: string;
    answeredAt?: string | null;
    dismissedAt?: string | null;
    answer?: string;
    askedOf?: { sessionId: string; title: string } | null;
    answeredBy?: { sessionId: string; title: string } | null;
    answerAttachments?: Array<{ name: string; kind: string }>;
    batchId?: string | null;
    batchIndex?: number | null;
    batchTotal?: number | null;
    draftAnswer?: string | null;
  }>;
  secrets: Array<{
    id: string;
    ref: string;
    entries: Array<{ name: string; description: string; existingAt?: string | null }>;
    answeredAt?: string | null;
    dismissedAt?: string | null;
    saved?: string[];
    skipped?: string[];
  }>;
  queue: Array<{ id: string; text: string; clientId?: string; attachments?: Array<{ id: string; number?: number; name: string }> }>;
  steering: string[];
  plan: {
    goal: { objective: string; status: string; doneWhen?: string | null } | null;
    todos: Array<{ id: string; content: string; status: string }>;
  };
}> {
  return harness.api('GET', `/api/sessions/${id}/chat`);
}

export type QueueResult = { queued: boolean; item?: { id: string; text: string; clientId?: string; steering?: boolean } };

/** The text a prompt carries for one inline reference (the brackets hold a zero-width space). */
export const token = (kind: string, id: string): string => `⟦​${kind}:${id}​⟧`;

export function privatePlanPrompts(): string[] {
  const dir = path.join(harness.dataDir, 'sessions', 'pi');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((file) => file.endsWith('.jsonl')).flatMap((file) =>
    fs.readFileSync(path.join(dir, file), 'utf8').split('\n').filter((line) => line.includes('<internal_plan_reminder>')));
}

/**
 * How many image blocks PI has been given: the transcripts it writes are the only place the provider's blocks show, so a
 * prompt that carried a picture is one whose images really reached the agent (not just its text).
 */
export function imageBlocksGiven(): number {
  const dir = path.join(harness.dataDir, 'sessions', 'pi');
  if (!fs.existsSync(dir)) return 0;
  let count = 0;
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.jsonl'))) {
    for (const line of fs.readFileSync(path.join(dir, file), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let entry: { type?: string; message?: { content?: unknown } };
      try { entry = JSON.parse(line) as typeof entry; } catch { continue; }
      const content = entry.message?.content;
      if (entry.type !== 'message' || !Array.isArray(content)) continue;
      count += content.filter((block: unknown) => (block as { type?: string }).type === 'image').length;
    }
  }
  return count;
}

/** Pick a free port so two worktrees running the suite never collide. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** Waits until the session's turn is blocked on a question (it is "running"). */
export async function waitForQuestion(id: string): Promise<{ id: string; question: string }> {
  return harness.waitFor(async () => {
    const data = await chat(id);
    return data.questions.find((item) => !item.answeredAt) ?? null;
  });
}

export async function waitForAssistant(id: string, timeoutMs = 30_000): Promise<TimelineLike> {
  return waitForItem(harness, id, (item) => item.kind === 'assistant', timeoutMs);
}

/** Boots the file's engine before its tests and stops it after them. Call once, inside the file's describe. */
export function useEngine(): void {
  beforeAll(async () => {
    harness = await startEngine(await freePort());
    const scope = await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace });
    scopeId = scope.id;
  }, 90_000);

  afterAll(async () => { await harness?.stop(); });
}
