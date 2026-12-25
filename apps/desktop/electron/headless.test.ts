import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { DesktopHeadless, headlessUrl } from './headless.js';
import { executePcTool } from './headless-tools.js';

const sessionId = 'c25f1d0f-2374-4d82-a36b-a572d5608044';
const roots: string[] = [];
async function folder() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'howlness-device-'));
  roots.push(temp);
  return fs.realpath(temp);
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { force: true, recursive: true })));
});

it('bounds PC file tools to the chosen folder and asks before writing', async () => {
  const root = await folder();
  const approve = vi.fn(async () => false);
  const local = (name: string, args: Record<string, unknown>) =>
    executePcTool(root, name, args, approve, new AbortController().signal);
  await fs.writeFile(path.join(root, 'README.md'), 'Local project');
  await fs.writeFile(path.join(root, '.env.local'), 'test credential');
  expect(await local('pc_list', { path: '.' })).toEqual({ ok: true, text: 'README.md' });
  expect(await local('pc_read', { path: 'README.md' })).toEqual({ ok: true, text: 'Local project' });
  for (const file of ['../elsewhere', 'C:\\outside', '.env.local', 'README.md:extra']) {
    expect((await local('pc_read', { path: file })).ok).toBe(false);
  }
  expect((await local('pc_write', { path: 'README.md', content: 'changed' })).ok).toBe(false);
  expect(await fs.readFile(path.join(root, 'README.md'), 'utf8')).toBe('Local project');
  approve.mockResolvedValueOnce(true);
  expect((await local('pc_write', { path: 'README.md', content: 'changed' })).ok).toBe(true);
  expect(await fs.readFile(path.join(root, 'README.md'), 'utf8')).toBe('changed');
  expect((await local('pc_command', { command: 'exit 0' })).ok).toBe(false);
  expect(approve).toHaveBeenLastCalledWith({
    title: 'Run a command on this PC?', detail: expect.stringContaining('exit 0'),
  });
});

it.each([false, true])('handles shared tool claims with acknowledgement lost = %s', async (lost) => {
  const root = await folder();
  await fs.writeFile(path.join(root, 'client.txt'), 'This PC');
  const progress = vi.fn();
  const submitted: Array<{ route: string; body: Record<string, unknown> }> = [];
  let polls = 0;
  let receivedLease: unknown;
  const transport: typeof fetch = async (input, init) => {
    const route = new URL(String(input)).pathname;
    expect(init?.redirect).toBe('error');
    if (route === '/v1/status') return Response.json({ protocol: 1, bootId: 'running-pi' });
    if (route === '/v1/sessions') return Response.json({ sessions: [{ id: sessionId, title: 'From AIssist' }] });
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    submitted.push({ route, body });
    if (route === `/v1/sessions/${sessionId}/turns`) {
      expect(body.profile).toBe('desktop');
      expect(body.bootId).toBe('running-pi');
      expect(body.tools).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'pc_read' })]));
      receivedLease = body.id;
      return Response.json({ accepted: true });
    }
    expect(body.id).toBe(receivedLease);
    if (route === '/v1/turn/claim') {
      if (lost) throw new TypeError('Network interrupted after claiming');
      return Response.json({ claimed: true });
    }
    if (route === '/v1/turn/result') return Response.json({ accepted: true });
    if (route === '/v1/turn' && ++polls === 1) return Response.json({
      calls: [{ id: 'tool-1', name: 'pc_read', args: { path: 'client.txt' } }], events: [],
    });
    if (route === '/v1/turn') return Response.json({
      calls: [], events: [{ seq: 1, type: 'reply', text: 'I read the PC file.' }, { seq: 2, type: 'done', reason: 'done' }],
    });
    throw new Error(`Unexpected route ${route}`);
  };
  const shared = new DesktopHeadless({ approve: async () => false, progress }, transport);
  expect(await shared.connect('https://pi.example.test')).toEqual([{ id: sessionId, title: 'From AIssist' }]);
  await shared.grantFolder(sessionId, root);
  await shared.send(sessionId, 'Continue on this PC');
  expect(submitted.filter(({ route }) => route === '/v1/turn/claim')).toHaveLength(1);
  expect(submitted.find(({ route }) => route === '/v1/turn/result')?.body.result).toEqual(lost
    ? { ok: false, text: expect.stringContaining('did not execute') }
    : { ok: true, text: 'This PC' });
  if (lost) expect(progress).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'tool' }));
  expect(progress).toHaveBeenLastCalledWith({ sessionId, type: 'reply', text: 'I read the PC file.' });
});

it('forwards shared approvals to the page and answers them on the server', async () => {
  const progress = vi.fn();
  const submitted: Array<{ route: string; body: Record<string, unknown> }> = [];
  const approval = {
    id: 'a_123', sessionId, runId: 'run-1', callId: 'call-1', toolName: 'bash',
    title: 'Run a shell command?', args: { command: 'npm test' }, createdAt: '2026-12-25T00:00:00Z',
  };
  const transport: typeof fetch = async (input, init) => {
    const route = new URL(String(input)).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    if (route === '/v1/status') return Response.json({ protocol: 1, bootId: 'boot-1' });
    if (route === '/v1/sessions') return Response.json({ sessions: [] });
    submitted.push({ route, body });
    if (route === `/v1/sessions/${sessionId}/turns`) return Response.json({ accepted: true });
    if (route === '/v1/turn') return Response.json({
      calls: [],
      events: [
        { seq: 1, type: 'approval.asked', approval },
        { seq: 2, type: 'approval.resolved', approvalId: approval.id, decision: 'allow_once' },
        { seq: 3, type: 'done', reason: 'done' },
      ],
    });
    if (route === `/v1/sessions/${sessionId}/approval`) return Response.json({ ok: true });
    throw new Error(`Unexpected route ${route}`);
  };
  const shared = new DesktopHeadless({ approve: async () => false, progress }, transport);
  await shared.connect('https://pi.example.test');
  await shared.send(sessionId, 'Run the tests');
  expect(progress).toHaveBeenCalledWith({ sessionId, type: 'approval', text: 'bash', approval });
  expect(progress).toHaveBeenCalledWith({
    sessionId, type: 'approval-resolved', text: 'allow_once', approvalId: approval.id, decision: 'allow_once',
  });
  await shared.approve(sessionId, approval.id, 'allow_once');
  expect(submitted.find(({ route }) => route === `/v1/sessions/${sessionId}/approval`)?.body).toEqual({
    approvalId: approval.id, decision: 'allow_once',
  });
  await expect(shared.approve(sessionId, approval.id, 'maybe')).rejects.toThrow(/Choose an approval/);
});

it('forwards chat-scoped API requests and refuses paths outside the shared API', async () => {
  const seen: Array<{ method: string; path: string; body?: unknown }> = [];
  const transport: typeof fetch = async (input, init) => {
    const route = new URL(String(input)).pathname;
    if (route === '/v1/status') return Response.json({ protocol: 1, bootId: 'boot-1' });
    if (route === '/v1/sessions') return Response.json({ sessions: [] });
    seen.push({ method: init?.method ?? 'GET', path: route, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json({ ok: true });
  };
  const shared = new DesktopHeadless({ approve: async () => false, progress: vi.fn() }, transport);
  await shared.connect('https://pi.example.test');
  await expect(shared.request('GET', `/api/sessions/${sessionId}/chat`)).resolves.toEqual({ ok: true });
  await expect(shared.request('POST', `/api/sessions/${sessionId}/config`, { mode: 'all' })).resolves.toEqual({ ok: true });
  expect(seen).toEqual([
    { method: 'GET', path: `/v1/api/sessions/${sessionId}/chat`, body: undefined },
    { method: 'POST', path: `/v1/api/sessions/${sessionId}/config`, body: { mode: 'all' } },
  ]);
  await expect(shared.request('GET', '/api/settings')).resolves.toEqual({ ok: true });
  await expect(shared.request('GET', '/api/../v1/status')).rejects.toThrow(/Invalid shared request/);
  await expect(shared.request('PATCH', '/api/sessions')).rejects.toThrow(/Invalid shared request/);
});

it('requires a clean HTTPS server address', () => {
  expect(headlessUrl(' https://pi.example.test/howlness/ ').href).toBe('https://pi.example.test/howlness/');
  for (const address of ['http://pi.example.test', 'https://key@pi.example.test', 'https://pi.example.test/#bad']) {
    expect(() => headlessUrl(address)).toThrow(/HTTPS address/);
  }
});
