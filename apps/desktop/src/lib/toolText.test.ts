import { describe, expect, it } from 'vitest';
import { cutPaths, midPath, planToolText, relativeToRoot, rootLabel, shortPath, stripRootCd, todoLines, toolFailure, toolOutcome, toolRowText, toolRowTitle, toolShowsRoot } from './toolText';

const ROOT = 'C:/Users/alex/Desktop/Current/PG/_Self/AI Research/howlness';
const WORKTREE = `${ROOT}/.worktrees/tool-rows`;

describe('stripRootCd', () => {
  it('drops a cd into the session root, whatever its quoting or separator', () => {
    expect(stripRootCd(`cd "${ROOT}" && git status`, ROOT)).toBe('git status');
    expect(stripRootCd(`cd '${ROOT}' ; ls`, ROOT)).toBe('ls');
    // Unquoted, a root without a space in it (a shell could not cd into one that has).
    expect(stripRootCd('cd /src/app && npm test', '/src/app')).toBe('npm test');
    expect(stripRootCd('cd "C:\\Users\\alex\\Desktop\\Current\\PG\\_Self\\AI Research\\howlness" && git status', ROOT)).toBe('git status');
  });

  it('keeps a cd into any other folder, because the rest of the line means something else there', () => {
    expect(stripRootCd('cd /tmp && ls', ROOT)).toBe('cd /tmp && ls');
    expect(stripRootCd(`cd ${ROOT}/apps && ls`, ROOT)).toBe(`cd ${ROOT}/apps && ls`);
    expect(stripRootCd(`cd ${WORKTREE} && ls`, ROOT)).toBe(`cd ${WORKTREE} && ls`);
    // A folder whose name only starts with the root's.
    expect(stripRootCd(`cd ${ROOT}2 && ls`, ROOT)).toBe(`cd ${ROOT}2 && ls`);
  });

  it('leaves a cd without a command after it alone', () => {
    expect(stripRootCd(`cd "${ROOT}"`, ROOT)).toBe(`cd "${ROOT}"`);
  });

  it('leaves alone a line that does not start with a cd', () => {
    expect(stripRootCd('git status', ROOT)).toBe('git status');
    expect(stripRootCd(`echo cd "${ROOT}" && x`, ROOT)).toBe(`echo cd "${ROOT}" && x`);
  });

  it('uses the root it is given, so a worktree session strips its own', () => {
    expect(stripRootCd(`cd "${WORKTREE}" && npm run check`, WORKTREE)).toBe('npm run check');
    expect(stripRootCd(`cd "${ROOT}" && npm run check`, WORKTREE)).toBe(`cd "${ROOT}" && npm run check`);
  });
});

describe('relativeToRoot', () => {
  it('turns an absolute path inside the root into a root-relative one', () => {
    expect(relativeToRoot(`edit ${ROOT}/apps/desktop/src/a.ts`, ROOT)).toBe('edit apps/desktop/src/a.ts');
    expect(relativeToRoot(`sed -n '186,200p' ${WORKTREE}/apps/desktop/src/a.ts`, ROOT)).toBe(`sed -n '186,200p' .worktrees/tool-rows/apps/desktop/src/a.ts`);
    // A path written with backslashes keeps them; the root is still what disappears.
    expect(relativeToRoot('C:\\Users\\alex\\Desktop\\Current\\PG\\_Self\\AI Research\\howlness\\apps\\a.ts', ROOT)).toBe('apps\\a.ts');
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

describe('toolRowText', () => {
  it('shows a bash command without the cd that repeats the session root', () => {
    const command = `cd "${ROOT}" && grep -rn "awaitingAnswer" apps/desktop/`;
    expect(toolRowText(command, { command }, ROOT)).toBe('grep -rn "awaitingAnswer" apps/desktop/');
  });

  it('prefers the whole command over an engine title that stopped early', () => {
    const command = `cd "${ROOT}" && git grep -n "xhigh" -- apps packages scripts | head -40`;
    expect(toolRowText(command.slice(0, 30), { command }, ROOT)).toBe('git grep -n "xhigh" -- apps packages scripts | head -40');
  });

  it('shows a file inside the session as a root-relative path with its end kept', () => {
    const file = `${WORKTREE}/apps/desktop/src/lib/components/ChatView.svelte`;
    expect(toolRowText(file, { path: file }, WORKTREE)).toBe('…/components/ChatView.svelte');
  });

  it('keeps a cd into another folder untouched', () => {
    const command = 'cd /tmp && ls';
    expect(toolRowText(command, { command }, ROOT)).toBe(command);
  });

  it('cuts the line at 160 characters, as the row always did', () => {
    const command = `echo ${'x'.repeat(300)}`;
    expect(toolRowText(command, { command }, ROOT)).toHaveLength(160);
  });
});

describe('toolRowTitle', () => {
  it('keeps the root and the full paths for the row tooltip', () => {
    const command = `cd "${ROOT}" && ls ${ROOT}/apps/desktop/src/lib/components/ChatView.svelte`;
    expect(toolRowTitle(command.slice(0, 20), { command })).toBe(command);
  });
});

describe('toolShowsRoot', () => {
  it('is true when the row repeats the root, whether by a cd or by an absolute path', () => {
    expect(toolShowsRoot(`cd "${ROOT}" && ls`, {}, ROOT)).toBe(true);
    expect(toolShowsRoot(`${WORKTREE}/apps/a.ts`, { path: `${WORKTREE}/apps/a.ts` }, ROOT)).toBe(true);
  });

  it('is false when the row mentions no root, or there is none', () => {
    expect(toolShowsRoot('grep -rn x apps/desktop/', {}, ROOT)).toBe(false);
    expect(toolShowsRoot('git diff', {}, '')).toBe(false);
  });
});

describe('rootLabel', () => {
  it('names the last folder of the root', () => {
    expect(rootLabel(ROOT)).toBe('howlness');
    expect(rootLabel(`${WORKTREE}/`)).toBe('tool-rows');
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

  it('counts what a read, a search and a command brought back', () => {
    expect(toolOutcome('read', true, 'a\nb\nc')).toBe('3 lines');
    expect(toolOutcome('read', true, 'one')).toBe('1 line');
    expect(toolOutcome('grep', true, 'a.ts:1: x\nb.ts:2: y')).toBe('2 results');
    expect(toolOutcome('grep', true, '')).toBe('nothing found');
    expect(toolOutcome('find', true, 'No matches found')).toBe('nothing found');
    expect(toolOutcome('bash', true, '')).toBe('no output');
    expect(toolOutcome('bash', true, 'done')).toBe('done');
    expect(toolOutcome('bash', true, 'a\nb\nc\n')).toBe('3 lines of output');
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
