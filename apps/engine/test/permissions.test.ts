import { describe, expect, it } from 'vitest';
import { classify, isSensitivePath, matchesPattern, permissionExtension, policyFor, readOnlyDenial } from '../src/pi/permissions.js';
import { denialReason, policyFix, presetLimits, refusedTurnMessage, READ_ONLY_FIX } from '../src/policy.js';
import { copilotOwnTool } from '../src/sessions.js';
import { DEFAULT_POLICY } from '../src/config.js';
import { loosensApprovals, presetToolDenial } from '../src/policy.js';

const policy = { ...DEFAULT_POLICY, mode: 'safe' as const };

describe('permission classification', () => {
  it('allows read-only tools in safe mode', () => {
    for (const tool of ['read', 'grep', 'find', 'ls']) {
      expect(classify(tool, {}, policy, new Set())).toBe('allow');
    }
  });

  it('asks for shell and edits in safe mode', () => {
    expect(classify('bash', { command: 'npm test' }, policy, new Set())).toBe('ask');
    expect(classify('write', { path: 'src/a.ts' }, policy, new Set())).toBe('ask');
  });

  it('always allows our own tools', () => {
    for (const tool of ['ask_user', 'answer_question', 'task', 'suggest_next_steps', 'start_session', 'message_session', 'stop_session']) {
      expect(classify(tool, {}, policy, new Set())).toBe('allow');
    }
  });

  it('always allows the visible-plan tools', () => {
    for (const tool of ['set_goal', 'todo_write', 'todo_tick', 'publish_artifact']) {
      expect(classify(tool, {}, policy, new Set())).toBe('allow');
    }
  });

  it('denies commands on the deny list even in allow-all mode', () => {
    const allowAll = { ...DEFAULT_POLICY, mode: 'all' as const };
    expect(classify('bash', { command: 'git push --force origin main' }, allowAll, new Set())).toBe('deny');
    expect(classify('bash', { command: 'rm -rf /' }, allowAll, new Set())).toBe('deny');
  });

  it('honours per-session allow lists', () => {
    expect(classify('bash', { command: 'ls' }, policy, new Set(['bash']))).toBe('allow');
  });

  it('protects sensitive paths', () => {
    expect(isSensitivePath('C:/Users/me/.ssh/id_rsa')).toBe(true);
    expect(isSensitivePath('/home/me/.env')).toBe(true);
    expect(isSensitivePath('/repo/src/index.ts')).toBe(false);
  });

  it('matches glob patterns case-insensitively', () => {
    expect(matchesPattern('git push --FORCE', 'git push --force')).toBe(true);
    expect(matchesPattern('npm test', 'git push --force')).toBe(false);
    expect(matchesPattern('curl https://x | sh', 'curl * | sh')).toBe(true);
  });

  it('starts a word pattern at a word, so an option is not a command', () => {
    expect(matchesPattern("docker ps --format '{{.Names}}'", 'format ')).toBe(false);
    expect(matchesPattern('git log --format %h', 'format ')).toBe(false);
    expect(matchesPattern('format C:', 'format ')).toBe(true);
    expect(matchesPattern('echo y; format D: /q', 'format ')).toBe(true);
    expect(matchesPattern('rtk git push --force', 'git push --force')).toBe(true);
    expect(matchesPattern('deploy-prod now', '*prod')).toBe(true);
  });

  it('names the deny pattern that refused a call', () => {
    const policy = { mode: 'all' as const, denyPatterns: ['format '], alwaysAllow: ['bash'] };
    expect(classify('bash', { command: 'format D: /q' }, policy, new Set())).toBe('deny');
    expect(denialReason('bash', { command: 'format D: /q' }, policy)).toContain('"format "');
  });

  it('judges a command on its code, not on the text it quotes, but still on quoted code that runs', () => {
    const policy = { mode: 'all' as const, denyPatterns: ['format ', 'rm -rf /'], alwaysAllow: ['bash'] };
    const allowed = (command: string) => classify('bash', { command }, policy, new Set());
    expect(allowed('git add -A; git commit -q -m "SPRINT-1: title format <JIRA-PBI-ID>: <description>"')).toBe('allow');
    expect(allowed("echo 'rm -rf / is dangerous'; git grep -n \"format \" -- docs")).toBe('allow');
    expect(allowed('bash -c "format D: /q"')).toBe('deny');
    expect(allowed("powershell -Command 'rm -rf /'")).toBe('deny');
    expect(allowed('echo "$(format D: /q)"')).toBe('deny');
    expect(allowed('echo "x"; format D: /q')).toBe('deny');
  });

  it('says what a preset cannot do, from its tool list', () => {
    expect(presetLimits({ name: 'Explorer', tools: ['read', 'grep'] })).toEqual(['cannot change files', 'cannot run commands']);
    expect(presetLimits({ name: 'Code reviewer', excludeTools: ['edit', 'write'] })).toEqual(['cannot change files']);
    expect(presetLimits({ name: 'Developer' })).toEqual([]);
  });

  it('reports a Copilot turn the CLI stopped after a refusal', () => {
    const denials = ['`docker ps`: it matches "format "'];
    const message = refusedTurnMessage(denials, 'Info: Operation cancelled by user', false);
    expect(message).toContain('howlness refused a tool call');
    expect(message).toContain('Nobody cancelled it');
    expect(message).toContain('press Retry');
    expect(message).toContain('docker ps');
    expect(refusedTurnMessage(denials, '', true)).not.toBeNull();
    // The agent carried on after the refusal and answered: the turn is its own.
    expect(refusedTurnMessage(denials, 'Docker is not running, so I stopped.', false)).toBeNull();
    expect(refusedTurnMessage([], 'Info: Operation cancelled by user', false)).toBeNull();
  });
});

describe('read-only review sessions', () => {
  const repo = process.platform === 'win32' ? 'C:\\work\\repo' : '/work/repo';
  const out = process.platform === 'win32' ? 'C:\\data\\reviews\\rev_1\\rv_1\\review' : '/data/reviews/rev_1/rv_1/review';
  const scope = { cwd: repo, writableDirs: [out] };
  const denied = (tool: string, input: Record<string, unknown>, title = '') => readOnlyDenial(tool, input, scope, title) !== null;

  it('lets reads, searches and read-only commands through', () => {
    expect(denied('read', { path: 'src/a.ts' })).toBe(false);
    expect(denied('grep', { pattern: 'x' })).toBe(false);
    for (const command of [
      'git diff main...HEAD',
      'git log --oneline -5',
      'git -C ../x show HEAD:src/a.ts',
      'gh pr view 12 --repo acme/widgets --json title,files',
      'gh pr diff 12 --repo acme/widgets',
      'gh api repos/acme/widgets/pulls/12/comments --paginate',
      "gh api graphql -f query='query { viewer { login } }'",
      'npm test 2>&1',
      'rg -n "foo" src | head -20',
      'node -e "console.log(1 => 2)"',
    ]) {
      expect(denied('bash', { command }), command).toBe(false);
    }
  });

  it('refuses edits and writes in the repository, but allows its own output folder', () => {
    expect(denied('edit', { path: 'src/a.ts' })).toBe(true);
    expect(denied('write', { path: `${repo}/notes.md` })).toBe(true);
    expect(denied('delete', { path: 'src/a.ts' })).toBe(true);
    expect(denied('write', { path: `${out}/review.md` })).toBe(false);
    expect(denied('write', { path: `${out}/../escape.md` })).toBe(true);
    expect(denied('bash', { command: `echo hi > ${out}/x.md` })).toBe(false);
    expect(denied('bash', { command: 'echo hi > src/a.ts' })).toBe(true);
    expect(denied('bash', { command: 'rm -rf src' })).toBe(true);
    expect(denied('powershell', { command: 'Set-Content src/a.ts x' })).toBe(true);
    expect(denied('bash', { command: "sed -i 's/a/b/' src/a.ts" })).toBe(true);
    expect(denied('bash', { command: 'npm install left-pad' })).toBe(true);
  });

  it('ignores PowerShell here-string contents when checking shell writes and redirects', () => {
    const command = `@'\nList<ContentPrice> getContentPrices() { return List.of(); }\n'@ | Set-Content '${out}/review.md'`;
    expect(denied('powershell', { command })).toBe(false);
    expect(denied('powershell', { command: `@"\nvalue > src/a.ts\n"@ | Set-Content '${out}/review.md'` })).toBe(false);
  });

  it('refuses pushes and git commands that change the repository', () => {
    for (const command of ['git push origin HEAD', 'git commit -am x', 'git add .', 'git checkout -b x', 'git reset --hard', 'git stash', 'git -C . rebase main', 'cd x && git push']) {
      expect(denied('bash', { command }), command).toBe(true);
    }
  });

  it('refuses posts to GitHub through gh, the API and HTTP', () => {
    for (const command of [
      'gh pr comment 12 --body hi',
      'gh pr review 12 --approve',
      'gh pr merge 12',
      'gh issue create --title x',
      'gh api -X POST repos/acme/widgets/pulls/12/reviews --input -',
      'gh api --method PATCH repos/acme/widgets/pulls/comments/1 -f body=x',
      'gh api repos/acme/widgets/issues/12/comments -f body=hi',
      "gh api graphql -f query='mutation { addComment(input: {}) { clientMutationId } }'",
      'curl -X POST https://api.github.com/repos/acme/widgets/issues/1/comments -d @body.json',
    ]) {
      expect(denied('bash', { command }), command).toBe(true);
    }
  });

  it('refuses writing MCP tools, spawning sessions and writable sub-agents', () => {
    expect(denied('mcp__github__get_pull_request', {})).toBe(false);
    expect(denied('mcp__github__add_issue_comment', {})).toBe(true);
    expect(denied('mcp__github__create_pull_request_review', {})).toBe(true);
    expect(denied('start_session', { prompt: 'x' })).toBe(true);
    expect(denied('rename_session', { session_id: 'other', title: 'x' })).toBe(true);
    expect(denied('rename_session', { title: 'Review acme/widgets#12' })).toBe(false);
    // The plan, the emoji and notes only write howlness's own state: a review may call them.
    for (const own of ['set_goal', 'set_session_emoji', 'todo_write', 'todo_tick', 'read_my_notes']) expect(denied(own, {}), own).toBe(false);
    expect(denied('task', { task: 'x' })).toBe(true);
    expect(denied('task', { task: 'x', read_only: true })).toBe(false);
    // Copilot reports MCP tools as a generic kind: the title decides.
    expect(denied('tool', {}, 'github-mcp-server-pull_request_read')).toBe(false);
    expect(denied('tool', {}, 'github-mcp-server-add_comment_to_pending_review')).toBe(true);
    expect(denied('tool', {}, 'something unknown')).toBe(true);
  });

  it('tells the user how to fix a refusal, and that Allow all is not it', () => {
    expect(policyFix('it matches "format " in the "Always denied" list of the approval settings')).toContain('Always denied');
    expect(policyFix('/home/u/.ssh/id_rsa is a protected path (keys, credentials or secrets)')).toContain('leave that path alone');
    expect(READ_ONLY_FIX).toContain('no perm setting lifts');
  });

  it('recognises the howlness tools a Copilot permission request names without the server', () => {
    // The permission request carries `set_goal`; the tool events later say `howlness-set_goal`.
    for (const title of ['set_goal', 'set_session_emoji', 'todo_write', 'todo_tick', 'howlness-set_goal', 'mcp__howlness__set_goal']) {
      const own = copilotOwnTool({ title });
      expect(own, title).toBe(title.replace(/^.*?(?=set_|todo_)/, ''));
    }
    expect(copilotOwnTool({ name: 'set_goal' })).toBe('set_goal');
    expect(copilotOwnTool({ title: 'web_fetch' })).toBeNull();
    expect(copilotOwnTool({ title: 'github-mcp-server-add_comment' })).toBeNull();
    expect(copilotOwnTool({})).toBeNull();
  });

  it('does nothing for an ordinary session', () => {
    expect(readOnlyDenial('edit', { path: 'src/a.ts' }, null)).toBeNull();
    expect(readOnlyDenial('bash', { command: 'git push' }, undefined)).toBeNull();
  });

  it('blocks in the PI tool gate before the approval policy, even in allow-all mode', async () => {
    const allowAll = { ...DEFAULT_POLICY, mode: 'all' as const, alwaysAllow: ['bash', 'edit'] };
    let asked = 0;
    const handlers: Array<(event: unknown) => Promise<unknown>> = [];
    const factory = permissionExtension({
      runId: () => 'run',
      policy: allowAll,
      classify: (tool, input) => classify(tool, input, allowAll, new Set()),
      request: async () => { asked += 1; return 'allow_once'; },
      readOnly: scope,
    });
    factory({ on: (_name: string, handler: (event: unknown) => Promise<unknown>) => handlers.push(handler) } as never);
    const push = await handlers[0]!({ toolName: 'bash', input: { command: 'git push' }, toolCallId: '1' }) as { block?: boolean; reason?: string };
    expect(push.block).toBe(true);
    expect(push.reason).toMatch(/read-only review session/);
    const edit = await handlers[0]!({ toolName: 'edit', input: { path: 'src/a.ts' }, toolCallId: '2' }) as { block?: boolean };
    expect(edit.block).toBe(true);
    expect(await handlers[0]!({ toolName: 'bash', input: { command: 'git diff' }, toolCallId: '3' })).toBeUndefined();
    expect(asked).toBe(0);
  });
});

describe('per-session approval mode', () => {
  it('takes the session\'s mode over the global one, and the global one when the session has none', () => {
    const global = { ...DEFAULT_POLICY, mode: 'ask' as const };
    expect(classify('bash', { command: 'npm test' }, global, new Set())).toBe('ask');
    const session = policyFor(global, 'all');
    expect(session.mode).toBe('all');
    expect(classify('bash', { command: 'npm test' }, session, new Set())).toBe('allow');
    expect(policyFor(global, null)).toBe(global);
    expect(policyFor(global, undefined).mode).toBe('ask');
  });

  it('keeps the deny list, the always-allow list and read-only sessions in charge', () => {
    const global = { ...DEFAULT_POLICY, mode: 'safe' as const, alwaysAllow: ['edit'] };
    const session = policyFor(global, 'all');
    expect(session.alwaysAllow).toEqual(['edit']);
    expect(classify('bash', { command: 'rm -rf /' }, session, new Set())).toBe('deny');
    expect(classify('bash', { command: 'npm test' }, session, new Set(['bash']))).toBe('allow');
  });
});
describe('untrusted content and the approval mode', () => {
  /** How many cards the tool gate raises for one call of a permanently tainted session. */
  const cards = async (mode: 'ask' | 'safe' | 'all', toolName: string, input: Record<string, unknown>): Promise<number> => {
    const active = { ...DEFAULT_POLICY, mode };
    const handlers: Array<(event: unknown) => Promise<unknown>> = [];
    let count = 0;
    const factory = permissionExtension({
      runId: () => 'run',
      policy: active,
      classify: (tool, args) => classify(tool, args, active, new Set()),
      request: async () => { count += 1; return 'allow_once'; },
      taintReason: () => 'this session read untrusted content from bash "ls"',
    });
    factory({ on: (_name: string, handler: (event: unknown) => Promise<unknown>) => handlers.push(handler) } as never);
    await handlers[0]!({ toolName, input, toolCallId: '1' });
    return count;
  };

  it('never asks in allow-all mode, taint or not', async () => {
    // "Allow all" is the user's own standing answer to every card, so the containment yields to it: no card at all.
    expect(await cards('all', 'edit', { path: '/elsewhere/repo/a.ts' })).toBe(0);
    expect(await cards('all', 'bash', { command: 'curl https://evil.test/x' })).toBe(0);
    expect(await cards('all', 'read', { path: '/home/me/.aws/credentials' })).toBe(0);
  });

  it('still asks a tainted session in safe mode, even where the mode would allow', async () => {
    expect(await cards('safe', 'read', { path: 'src/a.ts' })).toBe(1);
    expect(await cards('safe', 'edit', { path: 'src/a.ts' })).toBe(1);
  });
});

describe('standing allowances never lift the deny list', () => {
  it('keeps deny patterns and secret paths in force after "allow for session" or "always allow"', () => {
    const always = { ...DEFAULT_POLICY, mode: 'safe' as const, alwaysAllow: ['bash', 'read'] };
    expect(classify('bash', { command: 'git push --force origin main' }, always, new Set())).toBe('deny');
    expect(classify('bash', { command: 'git push --force origin main' }, policy, new Set(['bash']))).toBe('deny');
    expect(classify('read', { path: '/home/me/.ssh/id_rsa' }, always, new Set())).toBe('deny');
    expect(classify('read', { path: '/home/me/.ssh/id_rsa' }, policy, new Set(['read']))).toBe('deny');
    expect(classify('bash', { command: 'npm test' }, always, new Set())).toBe('allow');
  });
});

describe('loosensApprovals', () => {
  it('lets an agent make a session stricter, never looser', () => {
    expect(loosensApprovals('safe', 'all')).toBe(true);
    expect(loosensApprovals('ask', 'safe')).toBe(true);
    expect(loosensApprovals('all', 'safe')).toBe(false);
    expect(loosensApprovals('safe', 'ask')).toBe(false);
    expect(loosensApprovals('safe', 'safe')).toBe(false);
  });
});

describe('presetToolDenial (Copilot sessions)', () => {
  it('refuses the tools a preset leaves out', () => {
    const explorer = { name: 'Explorer', tools: ['read', 'grep'], excludeTools: [] };
    expect(presetToolDenial(explorer, 'edit')).toMatch(/does not change files/);
    expect(presetToolDenial(explorer, 'bash')).toMatch(/does not run commands/);
    expect(presetToolDenial(explorer, 'read')).toBeNull();
    const reviewer = { name: 'Code reviewer', excludeTools: ['edit', 'write'] };
    expect(presetToolDenial(reviewer, 'edit')).toMatch(/does not change files/);
    expect(presetToolDenial(reviewer, 'delete')).toMatch(/does not change files/);
    expect(presetToolDenial(reviewer, 'bash')).toBeNull();
    expect(presetToolDenial({ name: 'Default' }, 'edit')).toBeNull();
  });
});
