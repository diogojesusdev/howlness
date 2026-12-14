import fs from 'node:fs';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope, SessionSummary, UserMemoryState } from '@howlness/protocol';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';
import { tempDir } from './helpers/tmp.js';

/**
 * The user memory on a booted engine with the mock model: a note or a term any session saves with its tools is in the
 * system prompt of the next session of any folder, the user edits it through the routes, agents cannot write while the
 * user has switched that off, and a lowered limit refuses new entries without deleting any.
 */
let harness: Harness;
const folders: string[] = [];
let scopeA: Scope;
let scopeB: Scope;

function freePort(): Promise<number> {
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

const call = (tool: string, args: Record<string, unknown>) => `[call ${tool} ${JSON.stringify(args)}]`;
const NOTE = 'Replies short, reports start with the outcome';
const TERM = 'worktree.mjs land';
const state = () => harness.api<UserMemoryState>('GET', '/api/user-memory');
/** A session right after boot can be refused until the model runtime has loaded: try again until it has. */
const openSession = (scope: Scope, prompt: string): Promise<SessionSummary> => harness.waitFor(async () => {
  try {
    return await harness.api<SessionSummary>('POST', `/api/scopes/${scope.id}/sessions`, { prompt });
  } catch (error) {
    if (error instanceof Error && /not ready/.test(error.message)) return null;
    throw error;
  }
}, 60_000);
const toolResult = async (scope: Scope, tool: string, args: Record<string, unknown>): Promise<string> => {
  const session = await openSession(scope, call(tool, args));
  const item = await waitForItem(harness, session.id, (entry) => entry.kind === 'tool' && entry.name === tool && entry.resultText !== undefined, 60_000);
  return item.resultText ?? '';
};
const systemLines = async (scope: Scope, probe: string): Promise<string> => {
  const session = await openSession(scope, `[system ${probe}]`);
  return (await waitForItem(harness, session.id, (item) => item.kind === 'assistant' && /System prompt has/.test(item.text ?? ''), 90_000)).text ?? '';
};

describe('user memory (engine)', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort());
    for (const prefix of ['user-memory-a-', 'user-memory-b-']) folders.push(tempDir(prefix));
    scopeA = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: folders[0] });
    scopeB = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: folders[1] });
  }, 90_000);

  afterAll(() => {
    harness?.stop();
    for (const folder of folders) fs.rmSync(folder, { recursive: true, force: true });
  });

  it('shows what a session saved to a session of another folder', async () => {
    expect(await toolResult(scopeA, 'user_memory_save', { text: NOTE, kind: 'style' })).toMatch(/^Saved U-[0-9a-f]{6} \(style\)\. Notes: 1\/30\.$/);
    expect(await toolResult(scopeA, 'glossary_set', { term: 'land', meaning: TERM, aliases: ['landing'] })).toBe('Added "land". Glossary: 1/100.');
    const saved = await state();
    expect(saved.notes).toEqual([expect.objectContaining({ text: NOTE, kind: 'style', by: 'agent' })]);
    expect(saved.glossary).toEqual([expect.objectContaining({ term: 'land', aliases: ['landing'], by: 'agent' })]);

    const prompt = await systemLines(scopeB, 'Replies short');
    expect(prompt).toMatch(/- U-[0-9a-f]{6} \[style\] Replies short, reports start with the outcome/);
    expect(await systemLines(scopeB, 'also: landing')).toContain(`- land (also: landing): ${TERM}`);
    // The folder's own memory is separate: nothing of this is in memory_list.
    expect(await toolResult(scopeB, 'memory_list', {})).toMatch(/No memories yet/);
  }, 240_000);

  it('lets the user add, rewrite, rename and delete, and refuses a secret', async () => {
    const added = await harness.api<UserMemoryState>('POST', '/api/user-memory/notes', { text: 'Uses Windows and PowerShell', kind: 'background' });
    const note = added.notes.find((item) => item.text === 'Uses Windows and PowerShell')!;
    expect(note).toMatchObject({ by: 'user', kind: 'background' });
    const moved = await harness.api<UserMemoryState>('PUT', `/api/user-memory/notes/${note.id}`, { kind: 'preference' });
    expect(moved.notes.find((item) => item.id === note.id)?.kind).toBe('preference');
    await expect(harness.api('POST', '/api/user-memory/notes', { text: 'token: abcdefghijklmnop' })).rejects.toThrow(/400.*secret/);

    await harness.api('POST', '/api/user-memory/glossary', { term: 'gate', meaning: 'a check the harness runs', aliases: ['check'] });
    const renamed = await harness.api<UserMemoryState>('PUT', `/api/user-memory/glossary/${encodeURIComponent('check')}`, { term: 'gates' });
    expect(renamed.glossary.map((entry) => entry.term)).toContain('gates');
    await expect(harness.api('PUT', '/api/user-memory/glossary/gates', { term: 'land' })).rejects.toThrow(/409/);
    const gone = await harness.api<UserMemoryState>('DELETE', '/api/user-memory/glossary/gates');
    expect(gone.glossary.map((entry) => entry.term)).toEqual(['land']);
    await expect(harness.api('DELETE', '/api/user-memory/glossary/gates')).rejects.toThrow(/404/);
    const after = await harness.api<UserMemoryState>('DELETE', `/api/user-memory/notes/${note.id}`);
    expect(after.notes.map((item) => item.text)).toEqual([NOTE]);
    await expect(harness.api('DELETE', '/api/user-memory/notes/U-000000')).rejects.toThrow(/404/);
  }, 60_000);

  it('applies a lowered limit without deleting, and keeps agents out while writes are off', async () => {
    await harness.api('POST', '/api/settings', { userMemory: { maxNotes: 1, agentWrites: false } });
    const limited = await state();
    expect(limited).toMatchObject({ agentWrites: false, limits: { maxNotes: 1 }, defaults: { maxNotes: 30 }, ranges: { maxNotes: [1, 200] } });
    expect(limited.notes).toHaveLength(1);
    await expect(harness.api('POST', '/api/user-memory/notes', { text: 'one more' })).rejects.toThrow(/409.*full/);

    expect(await toolResult(scopeA, 'user_memory_save', { text: 'agent note' })).toMatch(/switched off agent writes/);
    expect((await state()).notes).toHaveLength(1);

    await harness.api('POST', '/api/settings', { userMemory: { maxNotes: null, agentWrites: true } });
    expect(await state()).toMatchObject({ agentWrites: true, limits: { maxNotes: 30 } });
    // An agent hitting the limit is told what it can do instead (no delete tool exists).
    await harness.api('POST', '/api/settings', { userMemory: { maxNotes: 1 } });
    expect(await toolResult(scopeA, 'user_memory_save', { text: 'one more agent note' })).toMatch(/^Not saved: .*user_memory_update.*only the user can/);
    await harness.api('POST', '/api/settings', { userMemory: { maxNotes: null } });
  }, 120_000);

  it('clears everything for the user', async () => {
    const cleared = await harness.api<UserMemoryState>('DELETE', '/api/user-memory');
    expect(cleared).toMatchObject({ notes: [], glossary: [], injectedChars: 0 });
  }, 30_000);
});
