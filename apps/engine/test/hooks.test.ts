import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { actionsFor, describeHook, globMatch, hookVarsIn, hookWaits, lintHook, repoKeyOf, resolveRunAs, validateHook, wildcardMatch, type HookDefinition, type HookRunSummary } from '@howlness/protocol';
import { setScopeCapability } from '../src/capability-scope.js';
import { tempDir } from './helpers/tmp.js';
import { parseHook, serializeHook } from '../src/features/hooks/format.js';
import { HookRunStore, HookStore, hooksDir, summaryOf } from '../src/features/hooks/store.js';
import { commandDirOf, gitActionOf, HookEngine, hookDenyText, hookNoteText, inScope, parseDecision, recentConversation, render, type HookEvent, type HookHost, type HookRow, type HookSession } from '../src/features/hooks/engine.js';
import { HookScheduler } from '../src/features/hooks/index.js';

let root = '';
const saved = { data: process.env.HOWLNESS_DATA_DIR, home: process.env.HOWLNESS_HOME, shipped: process.env.HOWLNESS_SHIPPED_HOOKS };

beforeEach(() => {
  root = tempDir('hooks-');
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
  delete process.env.HOWLNESS_HOME;
  delete process.env.HOWLNESS_SHIPPED_HOOKS;
});

afterEach(() => {
  if (saved.data === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = saved.data;
  if (saved.home !== undefined) process.env.HOWLNESS_HOME = saved.home;
  if (saved.shipped === undefined) delete process.env.HOWLNESS_SHIPPED_HOOKS;
  else process.env.HOWLNESS_SHIPPED_HOOKS = saved.shipped;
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

function host(answer: (prompt: string) => Promise<string> | string = () => '{"decision":"none"}'): HookHost & { notes: string[]; recorded: HookRunSummary[][]; agentNotes: string[]; rows: HookRow[] } {
  const notes: string[] = [];
  const recorded: HookRunSummary[][] = [];
  const agentNotes: string[] = [];
  const rows: HookRow[] = [];
  return {
    notes,
    recorded,
    agentNotes,
    rows,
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
    // One chat row per trigger, updated in place while its hooks run.
    recordRuns: (_id, _trigger, runs, row) => {
      const index = rows.findIndex((item) => item.itemId === row.itemId);
      if (index < 0) { rows.push({ ...row }); recorded.push(runs); } else { rows[index] = { ...row }; recorded[index] = runs; }
    },
    note: (_id, texts) => agentNotes.push(...texts),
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

  it('finds the folder a commit runs in from a cd or git -C', () => {
    const repo = path.join(root, 'repo');
    const worktree = path.join(repo, '.worktrees', 'my tree');
    fs.mkdirSync(worktree, { recursive: true });
    expect(commandDirOf('git commit -m x', repo)).toBe(repo);
    expect(commandDirOf('cd ".worktrees/my tree" && git add -A && git commit -m x', repo)).toBe(worktree);
    expect(commandDirOf(`git -C "${worktree}" commit -m x`, repo)).toBe(worktree);
    expect(commandDirOf('cd .worktrees && git -C "my tree" commit -m x', repo)).toBe(worktree);
    // A cd after the commit is not where it ran; a folder that does not exist is ignored.
    expect(commandDirOf('git commit -m x && cd .worktrees', repo)).toBe(repo);
    expect(commandDirOf('cd nowhere && git commit -m x', repo)).toBe(repo);
  });

  it('reads the diff of the folder the commit runs in', async () => {
    const repo = path.join(root, 'repo');
    const other = path.join(repo, 'other');
    fs.mkdirSync(other, { recursive: true });
    const folders: string[] = [];
    const h = host();
    h.diff = async (cwd) => { folders.push(cwd); return 'a diff'; };
    const { engine } = engineWith([base({ triggers: [{ on: 'git-before-commit' }], prompt: 'Changes: {{diff}}' })], h);
    const command = 'cd other && git add -A && git commit -m x';
    await engine.fire({ trigger: 'git-before-commit', session: session(), tool: { name: 'bash', args: { command }, command, paths: [] } });
    expect(folders).toEqual([other]);
  });

  it('tells a hook without tools that everything it needs is inline', async () => {
    const seen: string[] = [];
    const h = host();
    h.runModel = async ({ system }) => { seen.push(system); return { text: '{"decision":"none"}', costUsd: 0, model: 'mock/x' }; };
    const { engine } = engineWith([base({ prompt: 'Judge {{tool.command}}', tools: 'none' }), base({ name: 'Reader', prompt: 'Judge {{tool.command}}', tools: 'read-only' })], h);
    await engine.fire(toolEvent('bash', { command: 'ls' }));
    expect(seen).toHaveLength(2);
    expect(seen.filter((system) => system.includes('You have no tools'))).toHaveLength(1);
  });
});

describe('hook files', () => {
  it('keeps the Fusion standard tier when a hook is saved and reloaded', () => {
    const text = serializeHook(base({ model: 'copilot/fusion', effort: 'standard' }));
    expect(parseHook(text).hook).toMatchObject({ model: 'copilot/fusion', effort: 'standard' });
  });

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

  it.each([
    ['', false],
    ['enabled: true\n', true],
    ['enabled: "true"\n', true],
    ['enabled: false\n', false],
  ] as const)('loads a hook file with %j as enabled=%s', (setting, enabled) => {
    const loaded = new HookStore().saveRaw('guard', `---\nname: Guard\n${setting}triggers: [before-tool-call]\nactions: [deny]\n---\n`);
    expect(loaded).toMatchObject({ enabled, errors: [] });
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
    expect(store.list().filter((hook) => hook.origin === 'user').map((hook) => hook.id)).toEqual(['guard']);
  });
});

describe('hook engine', () => {
  it('denies with the static reason when a hook has no prompt, and records one row', async () => {
    const { engine, host: h } = engineWith([base()]);
    const result = await engine.fire(toolEvent('bash', { command: 'ls' }));
    expect(result.deny?.reason).toBe('Guard: no shell here');
    // The agent's copy says how the user can switch the hook off, everywhere or in this workspace only.
    const text = hookDenyText(result.deny!);
    expect(text).toContain('Guard: no shell here');
    expect(text).toContain('[Settings → Agentic hooks](howlness:settings/app/hooks/guard)');
    expect(text).toContain('[Workspace settings → Agentic hooks](howlness:settings/workspace/hooks/guard)');
    expect(hookDenyText({ reason: 'a reminder', hooks: ['Guard'] })).toBe('a reminder');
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

  it('only runs a due schedule in included workspaces that opted in', async () => {
    const first = { id: 'sc1', kind: 'folder' as const, label: 'First', path: path.join(root, 'first'), addedAt: '' };
    const second = { ...first, id: 'sc2', label: 'Second', path: path.join(root, 'second') };
    const h = host();
    const writeMemory = vi.fn();
    h.writeMemory = writeMemory;
    const { engine } = engineWith([base({
      enabled: false, triggers: [{ on: 'schedule', schedule: { everyMinutes: 5 } }],
      actions: ['write-memory'], memory: 'Schedule ran', scope: { mode: 'include', folders: [first.path, second.path] },
    })], h);
    const scheduler = new HookScheduler(engine, { list: () => [first, second] });
    await scheduler.tick(new Date(0));
    const due = new Date(5 * 60_000);
    await scheduler.tick(due);
    expect(writeMemory).not.toHaveBeenCalled();
    setScopeCapability(first.id, 'hook', 'user', 'guard', 'on');
    await scheduler.tick(due);
    expect(writeMemory.mock.calls).toEqual([[first.id, 'Schedule ran', 'Guard']]);
  });
});

describe('hook run modes', () => {
  const notify = (patch: Partial<HookDefinition> = {}) => base({ name: 'Ping', actions: ['notify'], reason: undefined, notify: 'saw {{tool.name}}', ...patch });

  it('picks a mode from the prompt and tools, and waits only when it can change what happens', () => {
    expect(resolveRunAs(base())).toBe('inline');
    expect(resolveRunAs(base({ prompt: 'x' }))).toBe('oneshot');
    expect(resolveRunAs(base({ prompt: 'x', tools: 'read-only' }))).toBe('session');
    expect(hookWaits(base(), 'before-tool-call')).toBe(true);
    expect(hookWaits(notify(), 'before-tool-call')).toBe(false);
    expect(hookWaits(notify({ wait: 'yes' }), 'before-tool-call')).toBe(true);
    expect(hookWaits(base(), 'after-agent-output')).toBe(false);
    expect(describeHook(base())).toContain('The session waits up to 60 s.');
  });

  it('refuses a reminder mode or wait: no with a blocking action', () => {
    expect(validateHook(base({ runAs: 'self-check', prompt: 'x' })).join(' ')).toContain('only reminds the agent');
    expect(validateHook(base({ wait: 'no' })).join(' ')).toContain('must wait');
    expect(validateHook(base({ runAs: 'self-check', prompt: 'x', actions: [] }))).toEqual([]);
    expect(validateHook(base({ frequency: 'every-n', everyN: 1 })).join(' ')).toContain('N of 2');
  });

  it('reads values in both forms and flags one the trigger does not fill', () => {
    expect(hookVarsIn('a ⟦hookvar:tool.name⟧ b {{ reply }}')).toEqual(['tool.name', 'reply']);
    expect(render('ran ⟦hookvar:tool.name⟧ and {{tool.name}}', new Map([['tool.name', 'bash']]))).toBe('ran bash and bash');
    expect(lintHook(base({ reason: 'bad ⟦hookvar:reply⟧' })).some((item) => item.level === 'error' && item.text.includes('"reply"'))).toBe(true);
  });

  it('gates by frequency: once per turn, once per session, every Nth time', async () => {
    const { engine, host: h } = engineWith([
      notify({ name: 'Turn', frequency: 'once-per-turn' }),
      notify({ name: 'Session', frequency: 'once-per-session' }),
      notify({ name: 'Third', frequency: 'every-n', everyN: 3 }),
    ]);
    const fire = async () => { await engine.fire(toolEvent('bash', { command: 'ls' })); await new Promise((done) => setTimeout(done, 5)); };
    for (let i = 0; i < 4; i += 1) await fire();
    engine.beginTurn('s1');
    await fire();
    const count = (name: string) => h.notes.filter((note) => note.startsWith(`${name}:`)).length;
    expect(count('Turn')).toBe(2);
    expect(count('Session')).toBe(1);
    expect(count('Third')).toBe(2);
  });

  it('runs hooks nothing waits for in the background and hands their notes over when they end', async () => {
    let release = () => undefined as void;
    const gate = new Promise<void>((done) => { release = done; });
    const slow = base({ name: 'Slow', actions: ['inject-context'], reason: undefined, prompt: 'judge', runAs: 'oneshot' });
    const { engine, host: h } = engineWith([slow], host(async () => { await gate; return '{"context":"mind the tests"}'; }));
    const result = await engine.fire(toolEvent('bash', { command: 'ls' }));
    expect(result.runs).toEqual([]);
    expect(h.recorded[0]![0]).toMatchObject({ name: 'Slow', state: 'running', waited: false });
    expect(h.rows[0]!.endedAt).toBeUndefined();
    release();
    await new Promise((done) => setTimeout(done, 10));
    expect(h.agentNotes).toEqual(['Slow: mind the tests']);
    expect(h.recorded[0]![0]).toMatchObject({ state: 'done', outcome: 'noted' });
    expect(h.rows[0]!.endedAt).toBeTruthy();
  });

  it('hands an Ask the agent hook\'s prompt to the agent as a reminder', async () => {
    const { engine } = engineWith([base({ name: 'Docs', runAs: 'self-check', actions: [], reason: undefined, prompt: 'update the docs for ⟦hookvar:tool.name⟧' })]);
    const result = await engine.fire(toolEvent('bash', { command: 'ls' }));
    expect(result.deny).toBeUndefined();
    expect(result.context).toEqual(['<hook_reminder hook="Docs">\nupdate the docs for bash\n</hook_reminder>']);
    expect(hookNoteText(['plain', result.context[0]!], 'Intro:')).toBe('<hook_notes>\nIntro:\nplain\n</hook_notes>\n<hook_reminder hook="Docs">\nupdate the docs for bash\n</hook_reminder>');
  });

  it('holds a call back once per turn for Ask the agent and wait', async () => {
    const { engine } = engineWith([base({ name: 'Tests', runAs: 'self-check-wait', actions: [], reason: undefined, prompt: 'run the tests first' })]);
    const first = await engine.fire(toolEvent('bash', { command: 'git commit' }));
    expect(first.deny?.reason).toContain('a reminder, not a refusal');
    expect((await engine.fire(toolEvent('bash', { command: 'git commit' }))).deny).toBeUndefined();
    engine.beginTurn('s1');
    expect((await engine.fire(toolEvent('bash', { command: 'git commit' }))).deny).toBeDefined();
  });

  it('tries a hook without applying anything', async () => {
    const { engine, host: h } = engineWith([]);
    const hook = { ...base({ actions: ['run-command', 'deny'], command: 'rm -rf x' }), id: 'try', path: '', errors: [] };
    const run = await engine.dryRun(hook, toolEvent('bash', { command: 'ls' }));
    expect(run).toMatchObject({ dry: true, outcome: 'denied' });
    expect(run.actions.join(' ')).toContain('would run rm -rf x');
    expect(h.recorded).toEqual([]);
  });

  it('carries the hidden session of a run in its summary, so the chat line can open it', async () => {
    const { engine } = engineWith([]);
    const hook = { ...base({ actions: ['inject-context'], reason: undefined, context: 'note', runAs: 'inline' }), id: 'note', path: '', errors: [] };
    const run = await engine.dryRun(hook, toolEvent('bash', { command: 'ls' }));
    expect(summaryOf(run)).not.toHaveProperty('childSessionId');
    expect(summaryOf({ ...run, childSessionId: 'child-1' }).childSessionId).toBe('child-1');
    expect(summaryOf({ ...run, childSessionId: null })).not.toHaveProperty('childSessionId');
  });

  it('keeps full multiline outcome text in the run while keeping its summary short', async () => {
    const text = `Check the changed file.\n${'Run its relevant tests before finishing. '.repeat(12)}\nReport failures.`;
    const { engine } = engineWith([]);
    const hook = { ...base({ actions: ['inject-context'], reason: undefined, context: text, runAs: 'inline' }), id: 'note', path: '', errors: [] };
    const run = await engine.dryRun(hook, toolEvent('bash', { command: 'ls' }));
    expect(run.detail).toBe(text);
    expect(summaryOf(run).detail).toHaveLength(200);
    expect(summaryOf(run).detail).toMatch(/…$/);

    const reminder = { ...hook, actions: [], context: undefined, prompt: text, runAs: 'self-check' as const };
    const reminderRun = await engine.dryRun(reminder, toolEvent('bash', { command: 'ls' }));
    expect(reminderRun.detail).toBe(`would remind the agent: ${text}`);
  });

  it('records the model settings and credits returned for a hook run', async () => {
    const h = host();
    h.runModel = async () => ({
      text: '{"decision":"none"}', costUsd: 0, model: 'copilot/example',
      effort: 'high', contextWindow: 200_000, contextTier: 'long_context', credits: 0.25,
    });
    const { engine } = engineWith([], h);
    const hook = { ...base({ prompt: 'Check the call' }), id: 'check', path: '', errors: [] };
    const run = await engine.dryRun(hook, toolEvent('bash', { command: 'ls' }));
    expect(run).toMatchObject({ model: 'copilot/example', effort: 'high', contextWindow: 200_000, contextTier: 'long_context', credits: 0.25 });
  });

  it('gives up a waited-for hook when the session is stopped', async () => {
    const { engine } = engineWith([base({ prompt: 'judge none' })], host(() => new Promise(() => undefined)));
    const pending = engine.fire(toolEvent('bash', { command: 'ls' }));
    await new Promise((done) => setTimeout(done, 10));
    engine.cancel('s1');
    const result = await pending;
    expect(result.deny).toBeUndefined();
    expect(result.runs[0]).toMatchObject({ outcome: 'nothing', detail: 'stopped' });
  });

  it('lets a workspace switch an app-enabled hook off', async () => {
    const { engine } = engineWith([base()]);
    setScopeCapability('sc1', 'hook', 'user', 'guard', 'off');
    expect((await engine.fire(toolEvent('bash', { command: 'ls' }))).deny).toBeUndefined();
    expect((await engine.fire(toolEvent('bash', { command: 'ls' }, { session: session({ scopeId: 'other' }) }))).deny).toBeDefined();
  });

  it('gives the hook model the session\'s recent conversation for a Context check', () => {
    const text = recentConversation([
      { kind: 'user', id: 'u', at: '', text: 'fix the bug' },
      { kind: 'tool', id: 't', at: '', callId: 'c', name: 'bash', title: 'npm test', ok: false },
    ] as never, 1000);
    expect(text).toBe('[user] fix the bug\n[tool bash] npm test (failed)');
  });
});

describe('shipped hooks', () => {
  it('lists them off, remembers explicit choices, and lets a copy keep the chosen state', () => {
    const store = new HookStore();
    const shipped = store.list().filter((hook) => hook.origin === 'builtin');
    expect(shipped.length).toBe(10);
    expect(shipped.some((hook) => hook.id === 'notify-long-turn')).toBe(false);
    expect(shipped.every((hook) => !hook.enabled && hook.errors.length === 0 && hook.tag)).toBe(true);
    const id = shipped[0]!.id;
    expect(store.setEnabled(id, false, 'builtin').enabled).toBe(false);
    const enabledId = shipped[1]!.id;
    store.setEnabled(enabledId, true, 'builtin');
    process.env.HOWLNESS_SHIPPED_HOOKS = 'on';
    const reloaded = new HookStore();
    expect(reloaded.get(id, 'builtin')?.enabled).toBe(false);
    expect(reloaded.get(enabledId, 'builtin')?.enabled).toBe(true);
    expect(reloaded.get(shipped[2]!.id, 'builtin')?.enabled).toBe(true);
    delete process.env.HOWLNESS_SHIPPED_HOOKS;
    expect(new HookStore().get(enabledId, 'builtin')?.enabled).toBe(true);
    expect(store.copyBuiltin(enabledId)).toMatchObject({ id: enabledId, origin: 'user', enabled: true });
    expect(store.copyBuiltin(id)).toMatchObject({ id, origin: 'user', overrides: true, enabled: false });
    expect(store.list().find((hook) => hook.id === id && hook.origin === 'builtin')?.shadowed).toBe(true);
    expect(store.active().filter((hook) => hook.id === id)).toEqual([expect.objectContaining({ origin: 'user' })]);
    expect(() => store.copyBuiltin(id)).toThrow();
    expect(store.save(null, { ...base(), name: shipped[1]!.name }).id).not.toBe(shipped[1]!.id);
  });

  it('reviews agent commits without a shipped check on ordinary tool calls', () => {
    const engine = new HookEngine({ store: new HookStore(), runs: new HookRunStore(() => path.join(root, 'runs.json')), host: host() });
    const matches = (trigger: HookEvent['trigger'], command: string) => engine.matching({
      trigger, session: session(), tool: { name: 'bash', args: { command }, command, paths: [] },
    }).map((hook) => hook.id);
    expect(matches('before-tool-call', 'echo example')).toEqual([]);
    expect(matches('git-before-commit', 'git commit -m example')).toEqual([]);
    setScopeCapability('sc1', 'hook', 'builtin', 'review-diff-before-commit', 'on');
    expect(matches('git-before-commit', 'git commit -m example')).toContain('review-diff-before-commit');
  });

  it('runs an OpenSpec hook only in an OpenSpec workspace or for a session linked to a change', () => {
    const store = new HookStore();
    store.setEnabled('dont-archive-unverified', true, 'builtin');
    const engine = new HookEngine({ store, runs: new HookRunStore(() => path.join(root, 'runs.json')), host: host() });
    const event = (patch: Partial<HookSession>): HookEvent => ({ trigger: 'openspec-before-step', session: session(patch), step: 'archive', change: 'c1' });
    const ids = (patch: Partial<HookSession>) => engine.matching(event(patch)).map((hook) => hook.id);
    expect(ids({})).not.toContain('dont-archive-unverified');
    expect(ids({ openspec: true })).toContain('dont-archive-unverified');
    fs.mkdirSync(path.join(root, 'repo', 'openspec'), { recursive: true });
    fs.writeFileSync(path.join(root, 'repo', 'openspec', 'config.yaml'), 'schema: spec-driven\n');
    expect(ids({})).toContain('dont-archive-unverified');
  });
});
