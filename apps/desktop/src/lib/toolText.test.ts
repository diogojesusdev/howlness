import { describe, expect, it } from 'vitest';
import { cutPaths, midPath, planToolText, relativeToRoot, shortPath, todoLines, toolFailure, toolOutcome, toolRowTitle } from './toolText';

const ROOT = 'C:/Users/alex/projects/howlness';
const WORKTREE = `${ROOT}/.worktrees/tool-rows`;

describe('relativeToRoot', () => {
  it('turns an absolute path inside the root into a root-relative one', () => {
    expect(relativeToRoot(`edit ${ROOT}/apps/desktop/src/a.ts`, ROOT)).toBe('edit apps/desktop/src/a.ts');
    expect(relativeToRoot(`sed -n '186,200p' ${WORKTREE}/apps/desktop/src/a.ts`, ROOT)).toBe(`sed -n '186,200p' .worktrees/tool-rows/apps/desktop/src/a.ts`);
    // A path written with backslashes keeps them; the root is still what disappears.
    expect(relativeToRoot('C:\\Users\\alex\\projects\\howlness\\apps\\a.ts', ROOT)).toBe('apps\\a.ts');
  });

  it('leaves paths outside the root, and folders that only start like it', () => {
    expect(relativeToRoot('edit C:/elsewhere/a.ts', ROOT)).toBe('edit C:/elsewhere/a.ts');
    expect(relativeToRoot(`edit ${ROOT}2/a.ts`, ROOT)).toBe(`edit ${ROOT}2/a.ts`);
    expect(relativeToRoot('edit apps/a.ts', ROOT)).toBe('edit apps/a.ts');
  });

  it('does nothing without a root', () => {
    expect(relativeToRoot('edit C:/x/a.ts', '')).toBe('edit C:/x/a.ts');
  });
});

describe('shortPath and cutPaths', () => {
  it('keeps the end of a long path: the file name and the folder it is in', () => {
    expect(shortPath('apps/desktop/src/lib/components/ChatView.svelte')).toBe('…/components/ChatView.svelte');
    expect(shortPath('a/b/c')).toBe('a/b/c');
  });

  it('cuts a long path through the middle, never at its tail', () => {
    const line = "sed -n '186,200p' apps/desktop/src/lib/components/ChatView.svelte";
    expect(cutPaths(line)).toBe("sed -n '186,200p' …/components/ChatView.svelte");
    expect(cutPaths(line)).not.toContain('apps/deskt…');
  });

  it('leaves short paths and plain commands alone', () => {
    expect(cutPaths('grep -rn "awaitingAnswer" apps/desktop/')).toBe('grep -rn "awaitingAnswer" apps/desktop/');
    expect(cutPaths('git diff')).toBe('git diff');
  });

  it('leaves a URL alone: it is one address, not a path that reads better by its end', () => {
    const url = 'https://github.com/owner/repo/blob/main/packages/protocol/src/index.ts';
    expect(cutPaths(`open ${url}`)).toBe(`open ${url}`);
  });
});

describe('toolRowTitle', () => {
  it('keeps the root and the full paths for the row tooltip', () => {
    const command = `cd "${ROOT}" && ls ${ROOT}/apps/desktop/src/lib/components/ChatView.svelte`;
    expect(toolRowTitle(command.slice(0, 20), { command })).toBe(command);
  });
});

describe('midPath', () => {
  it('keeps the drive and the last folders of a long path, cutting the middle', () => {
    expect(midPath('C:\\Users\\alex\\AppData\\Roaming\\com.howlness.app\\repos\\howlness')).toBe('C:\\…\\repos\\howlness');
    expect(midPath('/home/alex/src/howlness/apps/desktop')).toBe('/home/…/apps/desktop');
  });

  it('leaves a path short enough to read whole, without a trailing separator', () => {
    expect(midPath('C:\\Users\\alex\\proj')).toBe('C:\\Users\\alex\\proj');
    expect(midPath('C:\\Users\\alex\\Desktop\\Current\\proj')).toBe('C:\\…\\Current\\proj');
    expect(midPath('C:\\Users\\alex\\proj\\')).toBe('C:\\Users\\alex\\proj');
    expect(midPath('')).toBe('');
  });
});

describe('toolFailure', () => {
  it('gives a failed call its reason, or the plain note when it came back empty', () => {
    expect(toolFailure(false, 'Error: Search paths do not exist: a,b')).toBe('Error: Search paths do not exist: a,b');
    expect(toolFailure(false, '')).toBe('The tool failed without returning a message');
    expect(toolFailure(false, undefined)).toBe('The tool failed without returning a message');
  });

  it('has nothing to say about a call that did not fail', () => {
    expect(toolFailure(true, 'Error: in the output')).toBeNull();
    expect(toolFailure(undefined, '')).toBeNull();
  });
});

describe('toolOutcome', () => {
  it('gives an MCP call no read-style outcome, whatever its tool name says', () => {
    expect(toolOutcome('mcp__github__get_file_read', true, 'a\nb\nc')).toBe('');
  });

  it('says why a call failed, by the first line of what it printed', () => {
    expect(toolOutcome('bash', false, '\nError: ENOENT: no such file\n  at open')).toBe('Error: ENOENT: no such file');
    expect(toolOutcome('read', false, '')).toBe('failed');
  });

  it('counts what a search brought back, and says a command\'s result only when it is one line', () => {
    expect(toolOutcome('read', true, 'a\nb\nc')).toBe('');
    expect(toolOutcome('grep', true, 'a.ts:1: x\nb.ts:2: y')).toBe('2 results');
    expect(toolOutcome('grep', true, '')).toBe('nothing found');
    expect(toolOutcome('find', true, 'No matches found')).toBe('nothing found');
    expect(toolOutcome('bash', true, '')).toBe('');
    expect(toolOutcome('bash', true, 'done')).toBe('done');
    expect(toolOutcome('bash', true, 'a\nb\nc\n')).toBe('');
  });

  it('has nothing to say for a running call or a tool whose tick is enough', () => {
    expect(toolOutcome('bash', undefined, undefined)).toBe('');
    expect(toolOutcome('edit', true, 'Edited file')).toBe('');
    expect(toolOutcome('todo_write', true, 'Todo list updated.')).toBe('');
    // todo_tick answers with the whole list, which the row does not repeat.
    expect(toolOutcome('todo_tick', true, 'Todos (1/3 done):\n- [x] Read the code')).toBe('');
    expect(toolOutcome('start_session', true, 'Started')).toBe('');
  });

  it('cuts a long line', () => {
    expect(toolOutcome('bash', false, 'x'.repeat(200))).toHaveLength(70);
  });
});

describe('the plan tools', () => {
  const todos = [
    { content: 'Read the code', status: 'completed' },
    { content: 'Write the fix', status: 'in_progress' },
    { content: 'Land it', status: 'pending' },
    { content: '   ' },
  ];

  it('reads the steps of a todo_write call, dropping blank ones', () => {
    expect(todoLines({ todos })).toEqual([
      { content: 'Read the code', status: 'completed' },
      { content: 'Write the fix', status: 'in_progress' },
      { content: 'Land it', status: 'pending' },
    ]);
    expect(todoLines({})).toEqual([]);
    expect(todoLines(null)).toEqual([]);
  });

  it('summarises a todo_write as progress and the step in hand', () => {
    expect(planToolText('todo_write', { todos })).toBe('1/3 done · ▸ Write the fix');
    expect(planToolText('todo_write', { todos: [] })).toBe('todo list cleared');
  });

  it('summarises a todo_tick as the step it marked', () => {
    expect(planToolText('todo_tick', { step: 2, status: 'completed' })).toBe('step 2 · completed');
    expect(planToolText('todo_tick', { content: 'Run checks', status: 'in_progress' })).toBe('Run checks · in progress');
    expect(planToolText('todo_tick', { status: 'completed' })).toBeNull();
  });

  it('summarises set_goal as the objective, with a status that is not active', () => {
    expect(planToolText('set_goal', { objective: 'Ship it' })).toBe('Ship it');
    expect(planToolText('set_goal', { objective: 'Ship it', status: 'done' })).toBe('Ship it (done)');
    expect(planToolText('set_goal', { objective: '' })).toBe('goal cleared');
  });

  it('leaves every other tool to its call line', () => {
    expect(planToolText('bash', { command: 'ls' })).toBeNull();
  });
});
