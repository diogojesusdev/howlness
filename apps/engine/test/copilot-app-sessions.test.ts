import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import { copilotAppInstalled, copyAppSessionState, folderOfAppSession, listAppFolders, readAppSession } from '../src/copilot/app-sessions.js';

const A = '11111111-aaaa-bbbb-cccc-000000000001';
const B = '11111111-aaaa-bbbb-cccc-000000000002';
const C = '11111111-aaaa-bbbb-cccc-000000000003';
const NEW = '22222222-aaaa-bbbb-cccc-000000000001';

let root: string;
let home: string;
let work: string;
const saved = { copilot: process.env.COPILOT_HOME, local: process.env.LOCALAPPDATA };

function session(id: string, client: string, name: string, events: object[] | null): void {
  const dir = path.join(home, 'session-state', id);
  fs.mkdirSync(path.join(dir, 'checkpoints'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'workspace.yaml'), `id: ${id}\ncwd: ${work}\nclient_name: ${client}\nname: ${name}\ncreated_at: 2026-01-01T00:00:00Z\nupdated_at: 2026-01-02T00:00:00Z\n`);
  fs.writeFileSync(path.join(dir, 'checkpoints', 'index.md'), `checkpoints of ${id}`);
  if (events) fs.writeFileSync(path.join(dir, 'events.jsonl'), events.map((event) => JSON.stringify(event)).join('\n') + '\n');
}

beforeEach(() => {
  root = tempDir('copilot-app-');
  home = path.join(root, 'copilot');
  work = path.join(root, 'work');
  fs.mkdirSync(work, { recursive: true });
  process.env.COPILOT_HOME = home;
  process.env.LOCALAPPDATA = path.join(root, 'no-local-appdata');
});

afterEach(() => {
  for (const [key, value] of [['COPILOT_HOME', saved.copilot], ['LOCALAPPDATA', saved.local]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(root, { recursive: true, force: true });
});

const events = (id: string) => [
  { type: 'session.start', data: { sessionId: id }, timestamp: '2026-01-01T00:00:00Z' },
  { type: 'user.message', data: { content: 'fix the bug' }, timestamp: '2026-01-01T00:00:01Z' },
  { type: 'tool.execution_start', data: { toolCallId: 't1', toolName: 'bash', arguments: { command: 'ls' } }, timestamp: '2026-01-01T00:00:02Z' },
  { type: 'tool.execution_complete', data: { toolCallId: 't1', success: true, result: { content: 'a.txt' } }, timestamp: '2026-01-01T00:00:03Z' },
  { type: 'assistant.message', data: { content: 'Done', model: 'gpt-x' }, timestamp: '2026-01-01T00:00:04Z' },
];

describe('Copilot app sessions', () => {
  it('is not detected without sidebar state or the app binary', () => {
    expect(copilotAppInstalled()).toBe(false);
    expect(listAppFolders(new Set())).toEqual([]);
  });

  it('lists the sidebar folders, skipping howlness sessions and sessions without a log', () => {
    session(A, 'github/autopilot', 'Fix things', events(A));
    session(B, 'howlness', 'Mine', events(B));
    session(C, 'github/autopilot', 'No log', null);
    fs.mkdirSync(path.join(home, 'sidebar-sessions-state'), { recursive: true });
    fs.writeFileSync(path.join(home, 'sidebar-sessions-state', 'x.json'), JSON.stringify({ schemaVersion: 1, cwd: `\\\\?\\${work}`, sessionIds: [A, B, C] }));
    fs.writeFileSync(path.join(home, 'sidebar-sessions-state', 'x.json.tmp.1'), 'garbage');

    expect(copilotAppInstalled()).toBe(true);
    const folders = listAppFolders(new Set([A]));
    expect(folders).toHaveLength(1);
    expect(folders[0]).toMatchObject({ path: work, exists: true });
    expect(folders[0]!.sessions).toEqual([{ id: A, title: 'Fix things', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', imported: true }]);
    expect(folderOfAppSession(A)).toBe(work);
    expect(folderOfAppSession(C)).toBe(work);
    expect(folderOfAppSession('99999999-aaaa')).toBeNull();
  });

  it('turns the event log into a timeline and merges tool start with its result', () => {
    session(A, 'github/autopilot', 'New session', events(A));
    const data = readAppSession(A)!;
    expect(data.title).toBe('fix the bug');
    expect(data.model).toBe('gpt-x');
    expect(data.items.map((item) => item.kind)).toEqual(['user', 'tool', 'assistant']);
    expect(data.items[1]).toMatchObject({ kind: 'tool', name: 'bash', resultText: 'a.txt', ok: true, durationMs: 1000 });
    expect(data.items[2]).toMatchObject({ kind: 'assistant', text: 'Done', model: 'copilot/gpt-x' });
  });

  it('keeps why an imported tool call failed, even when only the error carries it', () => {
    const failed = (data: object) => [
      { type: 'tool.execution_start', data: { toolCallId: 't1', toolName: 'grep', arguments: {} }, timestamp: '2026-01-01T00:00:02Z' },
      { type: 'tool.execution_complete', data: { toolCallId: 't1', success: false, ...data }, timestamp: '2026-01-01T00:00:03Z' },
    ];
    const read = (data: object) => {
      session(A, 'github/autopilot', 'x', failed(data));
      return readAppSession(A)!.items[0];
    };
    expect(read({ error: { message: 'Search paths do not exist: a,b', code: 'failure' } })).toMatchObject({ ok: false, resultText: 'Search paths do not exist: a,b' });
    expect(read({ result: { content: 'Error: boom' }, error: { message: 'other' } })).toMatchObject({ ok: false, resultText: 'Error: boom' });
    expect(read({})).toMatchObject({ ok: false, resultText: 'The tool failed without returning a message' });
  });

  it('copies the state under a new id and leaves the original untouched', () => {
    session(A, 'github/autopilot', 'Fix things', [...events(A)]);
    const original = fs.readFileSync(path.join(home, 'session-state', A, 'events.jsonl'), 'utf8');
    fs.appendFileSync(path.join(home, 'session-state', A, 'events.jsonl'), '{"type":"user.mess');

    expect(copyAppSessionState(A, NEW)).toBe(true);
    const copy = path.join(home, 'session-state', NEW);
    const log = fs.readFileSync(path.join(copy, 'events.jsonl'), 'utf8');
    expect(log).toContain(NEW);
    expect(log).not.toContain(A);
    expect(log.endsWith('\n')).toBe(true);
    expect(log.split('\n').filter(Boolean).every((line) => JSON.parse(line))).toBe(true);
    const workspace = fs.readFileSync(path.join(copy, 'workspace.yaml'), 'utf8');
    expect(workspace).toContain(`id: ${NEW}`);
    expect(workspace).toContain('client_name: howlness');
    expect(fs.readFileSync(path.join(copy, 'checkpoints', 'index.md'), 'utf8')).toContain('checkpoints of');
    expect(fs.readFileSync(path.join(home, 'session-state', A, 'events.jsonl'), 'utf8').startsWith(original)).toBe(true);
    expect(fs.readFileSync(path.join(home, 'session-state', A, 'workspace.yaml'), 'utf8')).toContain('client_name: github/autopilot');
  });

  it('reports a failed copy and leaves nothing behind', () => {
    expect(copyAppSessionState(A, NEW)).toBe(false);
    expect(fs.existsSync(path.join(home, 'session-state', NEW))).toBe(false);
  });
});
