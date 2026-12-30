import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChangeNextSteps, ChecksReport, Scope, SessionSummary } from '@howlness/protocol';
import { startEngine, waitForItem, type Harness, type TimelineLike } from './helpers/engine.js';
import { copyFixture } from './openspec/fixtures.js';
import { removeTempDir } from './helpers/tmp.js';

/**
 * Phase 3 on a booted engine with the mock model: the openspec_* tools reach
 * PI sessions through the tool-host contributor, a change's Change Master
 * starts stages with openspec_run_stage (the mock scripts the call), a closed
 * gate comes back as the tool result, the Change Master hears when its child
 * finishes, a check runs in a Checks session through run_checks (ADR-0090), and
 * a commit after a finished Code review makes it stale.
 */
let harness: Harness;
let store = '';
let storeScope: Scope;
let plainScope: Scope;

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

const git = (args: string[], date: string) => execFileSync('git', args, {
  cwd: store,
  stdio: 'pipe',
  windowsHide: true,
  env: {
    ...process.env,
    GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date,
    GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.com',
  },
});

const base = () => `/api/scopes/${storeScope.id}/openspec`;
const call = (tool: string, args: Record<string, unknown>) => `[call ${tool} ${JSON.stringify(args)}]`;

async function sessionsOf(change: string): Promise<SessionSummary[]> {
  const state = await harness.api<{ sessions: SessionSummary[] }>('GET', '/api/state');
  return state.sessions.filter((session) => session.scopeId === storeScope.id && session.openspec?.change === change);
}

describe('OpenSpec orchestration (engine)', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort());
    store = copyFixture('tdd-store');
    // A change whose review asks for a revision, nothing applied yet: its Apply gate is closed.
    const changes = path.join(store, 'openspec', 'changes');
    fs.cpSync(path.join(changes, 'harden-auth'), path.join(changes, 'gated-change'), { recursive: true });
    const tasks = path.join(changes, 'gated-change', 'tasks.md');
    fs.writeFileSync(tasks, fs.readFileSync(tasks, 'utf8').replace(/\[x\]/gi, '[ ]'));
    fs.writeFileSync(path.join(changes, 'gated-change', 'review.md'), '# Review\n\n1. (blocking) No rollback plan.\n\nVERDICT: REVISE\nCHANGES_APPLIED: n/a\n');
    // Its own repo, with the code committed long ago.
    fs.mkdirSync(path.join(store, 'src'), { recursive: true });
    fs.writeFileSync(path.join(store, 'src', 'auth.ts'), 'export const login = () => true;\n');
    git(['init', '-q', '-b', 'main'], '2026-01-01T00:00:00Z');
    git(['config', 'core.autocrlf', 'false'], '2026-01-01T00:00:00Z');
    git(['add', '-A'], '2026-01-01T00:00:00Z');
    git(['commit', '-q', '-m', 'start'], '2026-01-01T00:00:00Z');
    storeScope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: store });
    // The code stages need a repo picked for the change: this store's own folder is its target here.
    await harness.api('PUT', `/api/scopes/${storeScope.id}/openspec/changes/harden-auth/repos`, { repos: [{ kind: 'folder', path: store }] });
    plainScope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace });
  }, 90_000);

  afterAll(async () => {
    await harness?.stop();
    if (store) removeTempDir(store);
  });

  it('gives sessions in an OpenSpec root the openspec tools, and no one else', async () => {
    const inStore = await harness.api<SessionSummary>('POST', `/api/scopes/${storeScope.id}/sessions`, { prompt: 'hello' });
    const inPlain = await harness.api<SessionSummary>('POST', `/api/scopes/${plainScope.id}/sessions`, { prompt: 'hello' });
    const tools = async (id: string) => (await harness.api<{ tools: string[] }>('GET', `/api/sessions/${id}/tools`)).tools;
    const storeTools = await harness.waitFor(async () => {
      const list = await tools(inStore.id);
      return list.length ? list : null;
    });
    expect(storeTools).toEqual(expect.arrayContaining(['openspec_status', 'openspec_run_stage', 'start_session']));
    const plainTools = await harness.waitFor(async () => {
      const list = await tools(inPlain.id);
      return list.length ? list : null;
    });
    expect(plainTools).toContain('start_session');
    expect(plainTools).not.toContain('openspec_status');
  }, 60_000);

  it('opens one Change Master per change, which starts a stage it is launched with and hears when it finishes', async () => {
    const opened = await harness.api<{ session: SessionSummary; created: boolean }>('POST', `${base()}/changes/harden-auth/change-master`, {});
    expect(opened.created).toBe(true);
    expect(opened.session).toMatchObject({ kind: 'workspace-master', presetId: 'workspace-master', title: 'Change Master · harden-auth', openspec: { change: 'harden-auth', stage: null } });
    const again = await harness.api<{ session: SessionSummary; created: boolean }>('POST', `${base()}/changes/harden-auth/change-master`, {});
    expect(again).toMatchObject({ created: false, session: { id: opened.session.id } });
    const workspaceMaster = opened.session.id;

    await harness.api('POST', `/api/sessions/${workspaceMaster}/message`, {
      text: `Run a code review. ${call('openspec_run_stage', { stage: 'Code review', name: 'Code review: first pass', notes: 'Focus on the reset flow.' })}`,
    });
    const result = await waitForItem(harness, workspaceMaster, (item) => item.kind === 'tool' && item.name === 'openspec_run_stage' && item.resultText !== undefined);
    // A check starts as a Checks session (ADR-0090): one read-only session that runs the picked checks side by side.
    expect(result.resultText).toMatch(/^Started a Checks session for harden-auth \(session \S+\) running Code review in parallel\./);

    const child = await harness.waitFor(async () => (await sessionsOf('harden-auth')).find((session) => session.openspec?.stage === 'Checks') ?? null);
    expect(child).toMatchObject({ title: 'Checks · harden-auth', launchedBy: workspaceMaster, presetId: 'checker', openspec: { change: 'harden-auth', stage: 'Checks', checks: ['Code review'] } });
    const prompt = await waitForItem(harness, child.id, (item) => item.kind === 'user');
    expect(prompt.text).toContain('Call run_checks once with checks ["code-review"] and change "harden-auth"');
    expect(prompt.text).toMatch(/\n\nNotes from the Change Master:\nFocus on the reset flow\.$/);

    // The child finishes its turn: the Workspace Master gets its last message and the change's state.
    const report = await waitForItem(harness, workspaceMaster, (item) => item.kind === 'user' && /^howlness: The Checks session/.test(item.text ?? ''), 60_000);
    expect(report.text).toContain(`"Checks · harden-auth" (\`${child.id}\`) of change harden-auth finished its turn.`);
    expect(report.sender).toMatchObject({ sessionId: child.id, title: 'Checks · harden-auth' });
    expect(report.text).toContain('## OpenSpec change `harden-auth`');
    expect((report as TimelineLike & { from?: string }).from).toBe('app');

    await expect(harness.api('POST', `/api/sessions/${child.id}/rename`, { title: 'Custom title' })).rejects.toThrow(/409.*no name to change/);
    await harness.api('POST', `/api/sessions/${child.id}/message`, {
      text: call('set_goal', { objective: 'Check the reset flow', title: 'Automatic title' }),
    });
    await waitForItem(harness, child.id, (item) => item.kind === 'tool' && item.name === 'set_goal' && item.resultText !== undefined);
    const index = path.join(harness.dataDir, 'sessions', 'index.json');
    const saved = await harness.waitFor(async () => {
      const records = JSON.parse(fs.readFileSync(index, 'utf8')) as Array<{ id: string; title?: string }>;
      return records.some((record) => record.id === child.id) ? records : null;
    });
    expect(saved.find((item) => item.id === child.id)).not.toHaveProperty('title');
    expect(saved.find((item) => item.id === workspaceMaster)).toHaveProperty('title', 'Change Master · harden-auth');
    expect((await sessionsOf('harden-auth')).find((item) => item.id === child.id)?.title).toBe('Checks · harden-auth');
  }, 120_000);

  it('tags a session its Change Master starts with the change and no stage, and gives it the emoji it asked for', async () => {
    const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/harden-auth/change-master`, {});
    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: call('start_session', { prompt: 'Fix the api service link', title: 'Fix api service link', emoji: '🔗' }) });
    const result = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.name === 'start_session' && item.resultText !== undefined);
    expect(result.resultText).toBeTruthy();
    const task = await harness.waitFor(async () => (await sessionsOf('harden-auth')).find((item) => item.title === 'Fix api service link') ?? null);
    expect(task).toMatchObject({ launchedBy: session.id, emoji: '🔗', openspec: { change: 'harden-auth', stage: null } });
    const prompt = await waitForItem(harness, task.id, (item) => item.kind === 'user');
    expect(prompt).toMatchObject({ text: 'Fix the api service link', sender: { sessionId: session.id, title: 'Change Master · harden-auth' } });
    expect((prompt as TimelineLike & { from?: string }).from).toBe('session');
  }, 90_000);

  it('refuses a user rename of a Change Master while its agent can still name it', async () => {
    const opened = await harness.api<{ session: SessionSummary; created: boolean }>('POST', `${base()}/changes/add-dark-mode/change-master`, {});
    const id = opened.session.id;
    expect(opened.session).toMatchObject({ title: 'Change Master · add-dark-mode', openspec: { change: 'add-dark-mode', stage: null } });
    await expect(harness.api('POST', `/api/sessions/${id}/rename`, { title: 'My own name' })).rejects.toThrow(/409.*named after the feature it drives/);
    expect((await sessionsOf('add-dark-mode')).find((item) => item.id === id)?.title).toBe('Change Master · add-dark-mode');

    await harness.api('POST', `/api/sessions/${id}/message`, { text: `${call('rename_session', { title: 'Toggle the theme' })} Say what you changed.` });
    const tool = await waitForItem(harness, id, (item) => item.kind === 'tool' && item.name === 'rename_session' && item.resultText !== undefined);
    expect(tool.resultText).toBe('Renamed this session to "Toggle the theme".');
    expect((await sessionsOf('add-dark-mode')).find((item) => item.id === id)?.title).toBe('Toggle the theme');
    await expect(harness.api('POST', `/api/sessions/${id}/rename`, { title: 'My own name' })).rejects.toThrow(/409.*named after the feature it drives/);
  }, 60_000);

  it('returns the gate text as the tool result when Apply cannot start', async () => {
    const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/gated-change/change-master`, {});
    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: call('openspec_run_stage', { stage: 'Apply', name: 'Apply it' }) });
    const result = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.name === 'openspec_run_stage' && item.resultText !== undefined);
    expect(result.resultText).toBe('Not started: Apply cannot start yet: the review verdict is REVISE: fix the findings and run Review again.');
    expect((await sessionsOf('gated-change')).filter((item) => item.openspec?.stage === 'Apply')).toEqual([]);

    // The digest says the same.
    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: call('openspec_status', {}) });
    const status = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.name === 'openspec_status' && item.resultText !== undefined);
    expect(status.resultText).toContain('review.md: REVISE, changes applied: n/a (does not pass yet: the review verdict is REVISE');
  }, 90_000);

  it('lets the Workspace Master hand a change to its Change Master and hear when it finishes', async () => {
    const { session: workspaceMaster } = await harness.api<{ session: SessionSummary; created: boolean }>('POST', `/api/scopes/${storeScope.id}/workspace-master`, {});
    expect(workspaceMaster).toMatchObject({ kind: 'workspace-master', title: 'Workspace Master' });
    expect(workspaceMaster.openspec ?? null).toBeNull();
    // The Change Master of the gated change is opened first, and has to be idle before it can be messaged.
    const { session: opened } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/gated-change/change-master`, {});
    await harness.waitFor(async () => ((await sessionsOf('gated-change')).find((item) => item.id === opened.id)?.state === 'idle' ? true : null), 60_000);

    await harness.api('POST', `/api/sessions/${workspaceMaster.id}/message`, {
      text: call('message_change_master', { change: 'gated-change', text: 'Say where the change stands.' }),
    });
    const sent = await waitForItem(harness, workspaceMaster.id, (item) => item.kind === 'tool' && item.name === 'message_change_master' && item.resultText !== undefined);
    expect(sent.resultText).toMatch(/^Message sent to the Change Master of gated-change\./);

    const master = (await sessionsOf('gated-change')).find((item) => item.kind === 'workspace-master')!;
    expect(master).toMatchObject({ title: 'Change Master · gated-change', messagedBy: workspaceMaster.id });
    const received = await waitForItem(harness, master.id, (item) => item.kind === 'user' && item.from === 'workspace-master');
    expect(received.sender).toMatchObject({ sessionId: workspaceMaster.id });
    expect(received.text).toBe('Say where the change stands.');
    await waitForItem(harness, workspaceMaster.id, (item) => item.kind === 'user' && item.from === 'app' && (item.text ?? '').includes(master.id), 60_000);
  }, 120_000);

  it('reports a finished Code review as fresh, then stale once the code is committed again', async () => {
    // The Checks session runs the check: a read-only sub-agent answers, and the run record plus the combined report land.
    const checks = (await sessionsOf('harden-auth')).find((item) => item.openspec?.stage === 'Checks')!;
    await harness.api('POST', `/api/sessions/${checks.id}/message`, { text: call('run_checks', { checks: ['code-review'] }) });
    const ran = await waitForItem(harness, checks.id, (item) => item.kind === 'tool' && item.name === 'run_checks' && item.resultText !== undefined, 60_000);
    expect(ran.resultText).toContain('Code review');
    const fresh = await harness.waitFor(async () => {
      const report = await harness.api<ChecksReport>('GET', `${base()}/changes/harden-auth/checks`);
      const review = report.checks.find((check) => check.name === 'Code review');
      return review?.run.kind === 'fresh' && !review.running ? report : null;
    }, 60_000);
    expect(fresh.code[0]).toMatchObject({ changedAt: '2026-01-01T00:00:00.000Z', error: null });
    const result = fresh.checks.find((check) => check.name === 'Code review')!.result;
    expect(result?.report).toMatch(/^checks-\d{8}-\d{4}(?:-\d+)?\.md$/);
    const { text } = await harness.api<{ text: string }>('GET', `${base()}/changes/harden-auth/reviews/${result!.report}`);
    expect(text).toContain('Code review');

    // Ticking a task is not code: it stays fresh.
    fs.appendFileSync(path.join(store, 'openspec/changes/harden-auth/tasks.md'), '- [ ] 9.9 later\n');
    const ticked = await harness.api<ChecksReport>('GET', `${base()}/changes/harden-auth/checks`);
    expect(ticked.checks.find((check) => check.name === 'Code review')?.run.kind).toBe('fresh');

    fs.writeFileSync(path.join(store, 'src', 'auth.ts'), 'export const login = () => false;\n');
    const seconds = Math.floor(Date.now() / 1000) + 60;
    git(['add', 'src'], `@${seconds} +0000`);
    git(['commit', '-q', '-m', 'fix'], `@${seconds} +0000`);
    const stale = await harness.api<ChecksReport>('GET', `${base()}/changes/harden-auth/checks`);
    const review = stale.checks.find((check) => check.name === 'Code review')!;
    expect(review.run.kind).toBe('stale');
    expect(review.run.kind === 'stale' && Date.parse(review.run.changedAt)).toBe(seconds * 1000);
    expect(stale.code[0]!.what).toMatch(/^commit /);

    // The same fact, as data on the next-steps route (no GitHub read: repos=0).
    const next = await harness.api<ChangeNextSteps>('GET', `${base()}/changes/harden-auth/next-steps?repos=0`);
    expect(next).toMatchObject({ change: 'harden-auth', stage: null, reposRead: false });
    expect(next.invalidations).toContainEqual(expect.objectContaining({ artifact: 'code-check', name: review.name, state: 'stale', since: new Date(seconds * 1000).toISOString() }));
    expect(Array.isArray(next.candidates)).toBe(true);
  }, 90_000);

  it('keeps a Change Master, with its history, when the change folder is renamed', async () => {
    const changes = path.join(store, 'openspec', 'changes');
    const rename = async (from: string, to: string, open: 'overview' | 'change-master') => {
      fs.cpSync(path.join(changes, 'harden-auth'), path.join(changes, from), { recursive: true });
      const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/${from}/change-master`, { prompt: 'Remember the word walrus.' });
      await waitForItem(harness, session.id, (item) => item.kind === 'assistant');
      // What the agent does when asked to shorten the name: move the folder.
      fs.renameSync(path.join(changes, from), path.join(changes, to));
      if (open === 'overview') await harness.api('GET', base());
      const opened = await harness.api<{ session: SessionSummary; created: boolean }>('POST', `${base()}/changes/${to}/change-master`, {});
      expect(opened.created).toBe(false);
      expect(opened.session).toMatchObject({ id: session.id, title: `Change Master · ${to}`, openspec: { change: to } });
      expect(opened.session.archivedAt ?? null).toBeNull();
      // The history is still there, and nothing is left under the old name.
      const history = await harness.api<{ items: TimelineLike[] }>('GET', `/api/sessions/${session.id}/chat`);
      expect(history.items.some((item) => item.kind === 'user' && (item.text ?? '').includes('walrus'))).toBe(true);
      expect(await sessionsOf(from)).toEqual([]);
      const masters = (await sessionsOf(to)).filter((item) => item.kind === 'workspace-master' && !item.archivedAt);
      expect(masters.map((item) => item.id)).toEqual([session.id]);
    };
    // The panel loads first, or the Change Master is opened straight away: both find the same session.
    await rename('desk-201-show-who-booked-each-desk', 'desk-201', 'overview');
    await rename('typo-in-the-name', 'fixed-name', 'change-master');
  }, 120_000);

  it('does not mistake a deleted change for a renamed one when two vanished at once', async () => {
    const changes = path.join(store, 'openspec', 'changes');
    for (const name of ['aa-one', 'bb-two']) {
      fs.cpSync(path.join(changes, 'harden-auth'), path.join(changes, name), { recursive: true });
      await harness.api('POST', `${base()}/changes/${name}/change-master`, {});
    }
    removeTempDir(path.join(changes, 'aa-one'));
    removeTempDir(path.join(changes, 'bb-two'));
    fs.cpSync(path.join(changes, 'harden-auth'), path.join(changes, 'cc-three'), { recursive: true });
    await harness.api('GET', base());
    // Nothing relates them, so neither master follows a guess; both stay (a Change Master is never archived).
    for (const name of ['aa-one', 'bb-two']) expect((await sessionsOf(name)).every((item) => !item.archivedAt)).toBe(true);
    expect(await sessionsOf('cc-three')).toEqual([]);
  }, 90_000);

  it('removes legacy titles when loading the index without changing stored chat', async () => {
    const stage = (await sessionsOf('harden-auth')).find((item) => item.openspec?.stage === 'Checks')!;
    const ordinary = await harness.api<SessionSummary>('POST', `/api/scopes/${storeScope.id}/sessions`, { prompt: 'Keep this chat.', title: 'Ordinary title' });
    const chat = async () => (await harness.api<{ items: TimelineLike[] }>('GET', `/api/sessions/${stage.id}/chat`)).items;
    await waitForItem(harness, stage.id, (item) => item.kind === 'assistant');
    const changeMaster = (await sessionsOf('harden-auth')).find((item) => item.kind === 'workspace-master' && !item.openspec?.stage)!;
    const before = (await chat()).filter((item) => item.kind === 'user').map((item) => item.text);
    const { workspace, dataDir } = harness;
    const file = path.join(dataDir, 'sessions', 'index.json');
    await harness.waitFor(async () => {
      const records = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{ id: string; state: string }>;
      return records.some((item) => item.id === ordinary.id && item.state === 'idle') ? true : null;
    });
    await harness.stop({ keep: true });
    const records = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{ id: string; title?: string; titleEdited?: boolean }>;
    Object.assign(records.find((item) => item.id === stage.id)!, { title: 'Legacy named review', titleEdited: true });
    Object.assign(records.find((item) => item.id === changeMaster.id)!, { title: 'Desk 201 by its booker', titleEdited: true });
    fs.writeFileSync(file, JSON.stringify(records));
    // Hold the model runtime back past the message below: a session opened in the first seconds after boot must
    // wait for it instead of resuming on the previous engine's mock provider URL.
    harness = await startEngine(await freePort(), { workspace, dataDir, env: { HOWLNESS_MODELS_BOOT_DELAY_MS: '3000' } });

    expect((await sessionsOf('harden-auth')).find((item) => item.id === stage.id)?.title).toBe('Checks · harden-auth');
    const migrated = await harness.waitFor(async () => {
      const written = JSON.parse(fs.readFileSync(file, 'utf8')) as typeof records;
      return written.find((item) => item.id === stage.id)?.title === undefined ? written : null;
    });
    expect(migrated.find((item) => item.id === stage.id)).not.toHaveProperty('titleEdited');
    expect(migrated.find((item) => item.id === changeMaster.id)).not.toHaveProperty('titleEdited');
    expect(migrated.find((item) => item.id === changeMaster.id)?.title).toBe('Desk 201 by its booker');
    expect(migrated.find((item) => item.id === ordinary.id)?.title).toBe('Ordinary title');
    expect((await chat()).filter((item) => item.kind === 'user').map((item) => item.text)).toEqual(before);
    await expect(harness.api('POST', `/api/sessions/${ordinary.id}/rename`, { title: 'Renamed ordinary session' })).resolves.toEqual({ ok: true });
    // The old flag no longer blocks the Change Master's own agent from naming it after its feature.
    await harness.api('POST', `/api/sessions/${changeMaster.id}/message`, { text: `${call('rename_session', { title: 'Desks named after their bookers' })} Done.` });
    const renamed = await waitForItem(harness, changeMaster.id, (item) => item.kind === 'tool' && item.name === 'rename_session' && item.resultText !== undefined);
    expect(renamed.resultText).toBe('Renamed this session to "Desks named after their bookers".');
    expect((await sessionsOf('harden-auth')).find((item) => item.id === changeMaster.id)?.title).toBe('Desks named after their bookers');
  }, 120_000);

  it('tags a Change Master task in a sibling repo of its multi-repo workspace, and never one outside it', async () => {
    await harness.api<Scope>('POST', '/api/scopes/multi-repo', { label: 'Planning', members: [storeScope.id, plainScope.id] });
    const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/harden-auth/change-master`, {});
    await harness.api('POST', `/api/sessions/${session.id}/message`, {
      text: call('start_session', { prompt: 'Fix the UI label', title: 'Fix UI label', repo: plainScope.label }),
    });
    const result = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.name === 'start_session' && item.resultText !== undefined);
    expect(result.resultText).toMatch(/^Started session /);
    const task = await harness.waitFor(async () => {
      const state = await harness.api<{ sessions: SessionSummary[] }>('GET', '/api/state');
      return state.sessions.find((item) => item.title === 'Fix UI label') ?? null;
    });
    expect(task).toMatchObject({ scopeId: plainScope.id, launchedBy: session.id, openspec: { change: 'harden-auth', stage: null } });
    const tools = await harness.waitFor(async () => {
      const list = (await harness.api<{ tools: string[] }>('GET', `/api/sessions/${task.id}/tools`)).tools;
      return list.length ? list : null;
    });
    expect(tools).not.toContain('openspec_status');

    const foreign = path.join(harness.workspace, 'foreign-ui');
    fs.mkdirSync(foreign, { recursive: true });
    const foreignScope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: foreign });
    await harness.api('POST', `/api/sessions/${session.id}/message`, {
      text: call('start_session', { prompt: 'Foreign task', title: 'Foreign task', repo: foreignScope.id }),
    });
    const refused = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.name === 'start_session' && /no repo/.test(item.resultText ?? ''));
    expect(refused.resultText).toContain('no repo');
    const state = await harness.api<{ sessions: SessionSummary[] }>('GET', '/api/state');
    expect(state.sessions.some((item) => item.title === 'Foreign task')).toBe(false);
  }, 120_000);
});
