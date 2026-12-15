import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { actionsFor, globMatch, repoKeyOf, validateHook, wildcardMatch, type HookDefinition, type HookRunSummary } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';
import { parseHook, serializeHook } from '../src/features/hooks/format.js';
import { HookRunStore, HookStore, hooksDir } from '../src/features/hooks/store.js';
import { gitActionOf, HookEngine, inScope, parseDecision, render, type HookEvent, type HookHost, type HookSession } from '../src/features/hooks/engine.js';
import { HookScheduler } from '../src/features/hooks/index.js';

let root = '';
const saved = { data: process.env.HOWLNESS_DATA_DIR, home: process.env.HOWLNESS_HOME };

beforeEach(() => {
  root = tempDir('hooks-');
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
  delete process.env.HOWLNESS_HOME;
});

afterEach(() => {
  if (saved.data === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = saved.data;
  if (saved.home !== undefined) process.env.HOWLNESS_HOME = saved.home;
  fs.rmSync(root, { recursive: true, force: true });
});

const base = (patch: Partial<HookDefinition> = {}): HookDefinition => ({
  name: 'Guard',
  enabled: true,
  triggers: [{ on: 'before-tool-call', tools: ['bash'] }],
  actions: ['deny'],
  scope: { mode: 'all' },
  prompt: '',
  reason: 'no shell here',
  model: 'auto',
  effort: 'low',
  contextLimit: 64_000,
  tools: 'none',
  timeoutSec: 60,
  maxRedo: 2,
  priority: 0,
  ...patch,
});

const session = (patch: Partial<HookSession> = {}): HookSession => ({
  id: 's1',
  title: 'Work',
  kind: 'work',
  subagent: false,
  scopeId: 'sc1',
  scopePath: path.join(root, 'repo'),
  workspace: 'repo',
  internal: false,
  repo: 'github.com/acme/api',
  cwd: path.join(root, 'repo'),
  branch: 'main',
  agent: 'default',
  model: 'mock/x',
  backend: 'openrouter',
  costUsd: 0,
  credits: null,
  createdAt: new Date().toISOString(),
  ...patch,
});

function host(answer: (prompt: string) => Promise<string> | string = () => '{"decision":"none"}'): HookHost & { notes: string[]; recorded: HookRunSummary[][] } {
  const notes: string[] = [];
  const recorded: HookRunSummary[][] = [];
  return {
    notes,
    recorded,
    runModel: async ({ prompt }) => ({ text: await answer(prompt), costUsd: 0.001, model: 'mock/x' }),
    runCommand: async (_cwd, command) => ({ code: 0, output: `ran ${command}` }),
    diff: async () => 'diff --git a/x b/x',
    notify: (_id, hook, text) => notes.push(`${hook}: ${text}`),
    writeMemory: () => undefined,
    addTodos: () => undefined,
    sendMessage: async () => undefined,
    startSession: async () => undefined,
    createArtifact: () => undefined,
    switchModel: async () => undefined,
    compact: async () => undefined,
    pause: async () => undefined,
    retry: async () => undefined,
    recordRuns: (_id, _trigger, runs) => recorded.push(runs),
  };
}

function engineWith(hooks: HookDefinition[], hookHost = host()): { engine: HookEngine; host: typeof hookHost } {
  const store = new HookStore();
  for (const hook of hooks) store.save(null, hook);
  return { engine: new HookEngine({ store, runs: new HookRunStore(() => path.join(root, 'runs.json')), host: hookHost }), host: hookHost };
}

const toolEvent = (name: string, args: Record<string, unknown>, extra: Partial<HookEvent> = {}): HookEvent => ({
  trigger: 'before-tool-call',
  session: session(),
  tool: { name, args, command: typeof args.command === 'string' ? args.command : undefined, paths: typeof args.path === 'string' ? [args.path] : [] },
  text: JSON.stringify(args),
  ...extra,
});

describe('hook catalog', () => {
  it('offers only the actions every chosen trigger has', () => {
    expect(actionsFor(['before-tool-call'])).toContain('modify-args');
    expect(actionsFor(['before-tool-call', 'after-agent-output'])).toEqual(['run-command', 'notify']);
  });

  it('refuses an action the trigger does not offer, and one that needs a prompt without one', () => {
    expect(validateHook(base({ actions: ['redo'] }))).toEqual(expect.arrayContaining([expect.stringContaining('not offered')]));
    expect(validateHook(base({ triggers: [{ on: 'before-agent-output' }], actions: ['redo'] })).join(' ')).toContain('needs a prompt');
    expect(validateHook(base())).toEqual([]);
  });

  it('matches tools, commands, paths and repos the way the editor describes', () => {
    expect(wildcardMatch('git commit*', 'git commit -m "x"')).toBe(true);
    expect(wildcardMatch('mcp__github__*', 'mcp__github__create_issue')).toBe(true);
    expect(globMatch('src/**/*.ts', 'src/a/b/c.ts')).toBe(true);
    expect(globMatch('*.env', 'C:\\repo\\config\\.env')).toBe(true);
    expect(globMatch('apps/engine/**', 'apps/desktop/x.ts')).toBe(false);
    expect(repoKeyOf('git@github.com:Acme/API.git')).toBe('github.com/acme/api');
    expect(repoKeyOf('https://ghe.example.com/acme/api.git')).toBe('ghe.example.com/acme/api');
  });

  it('knows git commits and pushes inside a shell line', () => {
    expect(gitActionOf('npm test && git -C repo commit -m x')).toBe('commit');
    expect(gitActionOf('git push origin HEAD')).toBe('push');
    expect(gitActionOf('git status')).toBeNull();
  });
});

describe('hook files', () => {
  it('round-trips a hook and keeps defaults out of the file', () => {
    const text = serializeHook(base({ prompt: 'Check {{tool.args}}', enabled: false }));
    expect(text).not.toContain('timeoutSec');
    expect(text).toContain('enabled: false');
    const { hook, errors } = parseHook(text);
    expect(errors).toEqual([]);
    expect(hook).toMatchObject({ name: 'Guard', enabled: false, prompt: 'Check {{tool.args}}', triggers: [{ on: 'before-tool-call', tools: ['bash'] }] });
  });

  it('reports a typo instead of running it', () => {
    const { hook, errors } = parseHook('---\nname: Bad\ntriggers: [before-tool-cal]\nactions: [deny]\n---\n');
    expect(errors.join(' ')).toContain('Unknown trigger');
    expect(hook.triggers).toEqual([]);
  });

  it('stores files in ~/.howlness/customize/agentic-hooks with unique ids', () => {
    const store = new HookStore();
    const first = store.save(null, base());
    const second = store.save(null, base());
    expect(first.id).toBe('guard');
    expect(second.id).toBe('guard-2');
    expect(path.dirname(first.path)).toBe(hooksDir());
    expect(hooksDir()).toBe(path.join(root, 'data', 'home', 'customize', 'agentic-hooks'));
    expect(store.setEnabled('guard', false).enabled).toBe(false);
    store.remove('guard-2');
    expect(store.list().map((hook) => hook.id)).toEqual(['guard']);
  });
});

describe('hook engine', () => {
  it('denies with the static reason when a hook has no prompt, and records one row', async () => {
    const { engine, host: h } = engineWith([base()]);
    const result = await engine.fire(toolEvent('bash', { command: 'ls' }));
    expect(result.deny?.reason).toBe('Guard: no shell here');
    expect(h.recorded).toHaveLength(1);
    expect(h.recorded[0]![0]).toMatchObject({ name: 'Guard', outcome: 'denied' });
    expect((await engine.fire(toolEvent('read', { path: 'a.ts' }))).deny).toBeUndefined();
  });

  it('lets the model decide, and ignores decisions outside the hook\'s actions', async () => {
    const answers = ['Looks risky.\n```json\n{"decision":"deny","reason":"writes a key"}\n```', '{"decision":"allow"}'];
    const { engine } = engineWith([base({ prompt: 'Judge {{tool.command}}', actions: ['deny'] })], host(() => answers.shift()!));
    expect((await engine.fire(toolEvent('bash', { command: 'echo' }))).deny?.reason).toBe('Guard: writes a key');
    const second = await engine.fire(toolEvent('bash', { command: 'echo' }));
    expect(second.deny).toBeUndefined();
    expect(second.allow).toBeUndefined();
  });

  it('changes the call\'s arguments for the next hook and for the caller', async () => {
    const { engine } = engineWith([
      base({ name: 'Fixer', prompt: 'fix', actions: ['modify-args'], priority: 5 }),
      base({ name: 'Checker', prompt: 'check {{tool.args}}', actions: ['deny'], priority: 1 }),
    ], host((prompt) => (prompt.startsWith('fix') ? '{"decision":"modify-args","args":{"command":"ls -la"}}' : prompt.includes('ls -la') ? '{"decision":"none"}' : '{"decision":"deny"}')));
    const result = await engine.fire(toolEvent('bash', { command: 'ls' }));
    expect(result.args).toEqual({ command: 'ls -la' });
    expect(result.deny).toBeUndefined();
  });

  it('fails open: a hook that times out or throws is skipped and says why', async () => {
    const slow = base({ prompt: 'slow', timeoutSec: 5 });
    const { engine } = engineWith([slow], host(() => { throw new Error('provider down'); }));
    const result = await engine.fire(toolEvent('bash', { command: 'ls' }));
    expect(result.deny).toBeUndefined();
    expect(result.runs[0]).toMatchObject({ outcome: 'failed' });
    expect(result.runs[0]!.detail).toContain('provider down');
  });

  it('sends the agent back at most maxRedo times per prompt', async () => {
    const redo = base({ triggers: [{ on: 'before-agent-output' }], actions: ['redo'], prompt: 'check', maxRedo: 1 });
    const { engine } = engineWith([redo], host(() => '{"decision":"redo","text":"run the tests"}'));
    const event: HookEvent = { trigger: 'before-agent-output', session: session(), reply: 'done', text: 'done' };
    expect((await engine.fire(event)).redo).toBe('Guard: run the tests');
    expect((await engine.fire(event)).redo).toBeUndefined();
    engine.resetTurn('s1');
    expect((await engine.fire(event)).redo).toBe('Guard: run the tests');
  });

  it('fires a context threshold once per crossing', async () => {
    const saver = base({ triggers: [{ on: 'context-threshold', percent: 80 }], actions: ['notify'], notify: 'context is filling up', reason: undefined });
    const { engine, host: h } = engineWith([saver]);
    const at = (percent: number): HookEvent => ({ trigger: 'context-threshold', session: session(), context: { percent, used: percent, size: 100 } });
    await engine.fire(at(70));
    await engine.fire(at(85));
    await engine.fire(at(90));
    expect(h.notes).toEqual(['Guard: context is filling up']);
    engine.resetContext('s1', 30);
    await engine.fire(at(81));
    expect(h.notes).toHaveLength(2);
  });

  it('runs the command first and hands its output to the prompt', async () => {
    let seen = '';
    const hook = base({ triggers: [{ on: 'git-before-commit' }], actions: ['run-command', 'deny'], command: 'npm run format', prompt: 'Output: {{command.output}}' });
    const { engine } = engineWith([hook], host((prompt) => { seen = prompt; return '{"decision":"none"}'; }));
    await engine.fire({ trigger: 'git-before-commit', session: session(), tool: { name: 'bash', args: { command: 'git commit -m x' }, command: 'git commit -m x', paths: [] } });
    expect(seen).toContain('Output: ran npm run format');
  });

  it('never runs a disabled hook or one with errors', async () => {
    const { engine } = engineWith([base({ enabled: false })]);
    expect((await engine.fire(toolEvent('bash', { command: 'ls' }))).runs).toEqual([]);
  });
});

describe('hook scope', () => {
  const where = (patch: Partial<HookSession> = {}) => ({ session: session(patch) });

  it('matches a repo by its remote, so every clone and worktree counts', () => {
    const hook = { scope: { mode: 'include' as const, repos: ['https://github.com/Acme/API.git'] } };
    expect(inScope(hook, where())).toBe(true);
    expect(inScope(hook, where({ cwd: path.join(root, 'worktrees', 'feature'), scopePath: path.join(root, 'clones', 'api') }))).toBe(true);
    expect(inScope(hook, where({ repo: 'github.com/acme/web' }))).toBe(false);
  });

  it('excludes folders and their subfolders', () => {
    const hook = { scope: { mode: 'exclude' as const, folders: [path.join(root, 'repo')] } };
    expect(inScope(hook, where())).toBe(false);
    expect(inScope(hook, where({ scopePath: path.join(root, 'other'), cwd: path.join(root, 'other'), repo: null }))).toBe(true);
  });

  it('lets the switch decide sessions with no workspace', () => {
    const none = where({ internal: true, repo: null });
    expect(inScope({ scope: { mode: 'all' } }, none)).toBe(true);
    expect(inScope({ scope: { mode: 'all', noWorkspace: false } }, none)).toBe(false);
    expect(inScope({ scope: { mode: 'include', repos: ['github.com/acme/api'] } }, none)).toBe(false);
    expect(inScope({ scope: { mode: 'include', repos: ['github.com/acme/api'], noWorkspace: true } }, none)).toBe(true);
  });
});

describe('hook helpers', () => {
  it('fills known variables and blanks unknown ones', () => {
    expect(render('{{ tool.name }} / {{nope}}', new Map([['tool.name', 'bash']]))).toBe('bash / ');
  });

  it('reads the last JSON object of an answer, fenced or not', () => {
    expect(parseDecision('I think so. {"decision":"redo","text":"a {b}"}')).toMatchObject({ decision: 'redo', text: 'a {b}' });
    expect(parseDecision('nothing to see')).toBeNull();
    expect(parseDecision('{"decision":"explode"}')).toMatchObject({ decision: 'none' });
  });

  it('knows when a schedule is due', () => {
    const now = new Date(2026, 11, 14, 9, 5);
    expect(HookScheduler.due({ everyMinutes: 10 }, now.getTime() - 11 * 60_000, now)).toBe(true);
    expect(HookScheduler.due({ everyMinutes: 10 }, now.getTime() - 9 * 60_000, now)).toBe(false);
    expect(HookScheduler.due({ at: '09:00' }, new Date(2026, 11, 13, 9, 0).getTime(), now)).toBe(true);
    expect(HookScheduler.due({ at: '09:00' }, new Date(2026, 11, 14, 9, 1).getTime(), now)).toBe(false);
    expect(HookScheduler.due({ at: '09:00', day: 2 }, 0, now)).toBe(false);
  });
});
