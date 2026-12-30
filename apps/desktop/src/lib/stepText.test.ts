import { describe, expect, it } from 'vitest';
import { commandPhrase, filesOf, lineChange, stepIcon, stepOutcome, stepPhrase, stepsSummary, type ToolItem } from './stepText';

const ROOT = 'C:\\code\\shop';
let n = 0;
const tool = (name: string, args: unknown, extra: Partial<ToolItem> = {}): ToolItem => ({ kind: 'tool', id: `t${(n += 1)}`, at: '', callId: 'c', name, title: name, args, ok: true, resultText: 'ok', ...extra });
const PATCH = `*** Begin Patch\n*** Update File: ${ROOT}\\src\\cart.mjs\n@@\n export function total(items) {\n-  return 1;\n+  return 2;\n+  // done\n }\n*** End Patch\n`;

describe('stepIcon', () => {
  it('distinguishes skill calls without changing other tool icons', () => {
    expect(stepIcon(tool('tool', {}, { title: 'Using skill: openspec-workflow' }))).toBe('skill');
    expect(stepIcon(tool('skill', { skill: 'openspec-workflow' }))).toBe('skill');
    expect(stepIcon(tool('tool', {}, { title: 'Using skillful search' }))).toBe('wrench');
    expect(stepIcon(tool('mcp__howlness__pin_skill', { name: 'openspec-workflow' }))).toBe('wrench');
    expect(stepIcon(tool('bash', { command: 'echo hello' }))).toBe('terminal');
  });
});

describe('stepPhrase', () => {
  it('shows the description an agent gave with a command, on either backend', () => {
    expect(stepPhrase(tool('bash', { command: 'rtk node src/cart.check.mjs', description: 'Run the cart check to capture failure' }), ROOT)).toBe('Run the cart check to capture failure');
  });

  it('words the calls Copilot really sends', () => {
    expect(stepPhrase(tool('tool', { pattern: 'total', paths: '.', output_mode: 'content' }, { title: "Searching for 'total'" }), ROOT)).toBe('Search for “total”');
    expect(stepPhrase(tool('read', { pattern: 'src/**/*', paths: '.' }), ROOT)).toBe('Find files matching src/**/*');
    expect(stepPhrase(tool('read', { path: `${ROOT}\\src\\cart.mjs`, view_range: [1, 40] }), ROOT)).toBe('Read cart.mjs, lines 1–40');
    expect(stepPhrase(tool('edit', { patch: PATCH }), ROOT)).toBe('Edit cart.mjs');
    expect(stepPhrase(tool('mcp__howlness__todo_tick', { step: 2 }), ROOT)).toBe('Plan: step 2 · completed');
  });

  it('words the calls PI sends', () => {
    expect(stepPhrase(tool('read', { path: 'src/a.ts', offset: 10, limit: 5 }), ROOT)).toBe('Read a.ts, lines 10–14');
    expect(stepPhrase(tool('edit', { path: 'src/a.ts', edits: [] }), ROOT)).toBe('Edit a.ts');
    expect(stepPhrase(tool('write', { path: 'src/new.ts', content: 'x' }), ROOT)).toBe('Write new.ts');
    expect(stepPhrase(tool('mcp__jira__get_issue', { key: 'AB-1' }), ROOT)).toBe('jira · get issue · AB-1');
    expect(stepPhrase(tool('web_search', { query: 'svelte 5' }), ROOT)).toBe('Search the web for “svelte 5”');
  });

  it('survives a call whose arguments say nothing', () => {
    for (const name of ['bash', 'read', 'edit', 'write', 'grep', 'tool', 'mcp__x__y', 'todo_write', 'delete']) expect(stepPhrase(tool(name, undefined, { title: '' }), ROOT)).toBeTruthy();
  });
});

describe('commandPhrase', () => {
  it('says what common commands do, without the cd, the pipe and the flags', () => {
    const phrases: Array<[string, string]> = [
      ['cd "C:\\code\\shop"; npx vitest run test/pay.test.ts --reporter=verbose 2>&1 | Select-String -Pattern "passed"', 'Run the tests in pay.test.ts'],
      ["cd /x && sed -n '10,40p' src/a.ts", 'Read a.ts, lines 10–40'],
      ['cat src/a.ts | head -40', 'Read a.ts'],
      ['grep -rn "a && b" src', 'Search for “a && b”'],
      ['Get-ChildItem -Recurse src', 'List files in src'],
      ["Get-ChildItem -Recurse -File src | Select-String -Pattern 'pay|/api' | Select-Object Path", 'Search for “pay|/api”'],
      ['git status --short && git diff', 'Check git status and look at the changes'],
      ['git status; git log; git diff; ls', 'Check git status and look at recent commits, +2 more'],
      ['npm run check', 'Run the check script'],
      ['npm test', 'Run the tests'],
      ["python - <<'EOF'\nimport os; os.remove('x')\nEOF", 'Run a short script'],
      ['terraform plan -out x', 'Run terraform plan -out x'],
    ];
    for (const [command, phrase] of phrases) expect(commandPhrase(command)).toBe(phrase);
  });

  it('never comes back empty', () => {
    for (const command of ['', 'cd x', '"', '|', '&&', 'echo hi']) expect(commandPhrase(command)).toBeTruthy();
  });
});

describe('files and outcomes', () => {
  it('lists each file once, changed ones with their lines, relative to the session', () => {
    const files = filesOf([
      tool('read', { path: `${ROOT}\\src\\cart.mjs` }), tool('edit', { patch: PATCH }), tool('bash', { command: 'cat src/other.ts' }),
      tool('edit', { path: 'src/b.ts', edits: [{ oldText: 'a\nb\nc', newText: 'a\nX\nY\nc' }] }), tool('edit', { path: 'src/broken.ts', edits: [] }, { ok: false }),
    ], ROOT);
    expect(files.changed.map((file) => [file.path, file.added, file.removed])).toEqual([['src/cart.mjs', 2, 1], ['src/b.ts', 2, 1]]);
    expect(files.read.map((file) => file.path)).toEqual(['src/other.ts']);
  });

  it('counts only the lines that differ', () => {
    expect(lineChange('a\nb\nc', 'a\nc')).toEqual({ added: 0, removed: 1 });
    expect(lineChange('same', 'same')).toEqual({ added: 0, removed: 0 });
  });

  it('ends a row with the test counts, the changed lines or the reason it failed', () => {
    const vitest = ' Test Files  1 failed (1)\n      Tests  1 failed | 6 passed (7)\n';
    expect(stepOutcome(tool('bash', { command: 'x' }, { ok: false, resultText: vitest }))).toBe('1 failed, 6 passed');
    expect(stepOutcome(tool('bash', { command: 'x' }, { resultText: '==== 12 passed in 0.31s ====\nbye' }))).toBe('12 passed');
    expect(stepOutcome(tool('edit', { patch: PATCH }))).toBe('+2 −1');
    expect(stepOutcome(tool('bash', { command: 'cat a.ts; git log' }, { resultText: 'export const a = 1;' }))).toBe('');
    expect(stepOutcome(tool('bash', { command: 'node x.mjs' }, { resultText: 'done' }))).toBe('done');
    expect(stepOutcome(tool('bash', { command: 'cat a.ts' }, { ok: false, resultText: 'no such file' }))).toBe('no such file');
    expect(stepOutcome(tool('read', { path: 'x' }, { ok: false, resultText: 'ENOENT' }))).toBe('ENOENT');
  });

  it('sums up a run nobody titled', () => {
    expect(stepsSummary([tool('read', { path: 'a.ts' }), tool('read', { path: 'b.ts' }), tool('edit', { path: 'a.ts', edits: [] }), tool('bash', { command: 'ls' })])).toBe('Edited a.ts, read 2 files, ran 1 command');
  });
});
