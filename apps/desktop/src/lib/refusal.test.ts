import { describe, expect, it } from 'vitest';
import { parseRefusalNotice, parseRefusedTurn, refusalDetail, shortCall } from './refusal';

// The message `refusedTurnMessage` (apps/engine/src/policy.ts) builds for a Copilot turn the CLI ended on a refusal.
const TURN = [
  'howlness refused a tool call, so the Copilot CLI stopped the turn. Nobody cancelled it: the CLI words any refusal as "Operation cancelled by user".',
  '- `read C:\\Users\\me\\OneDrive\\work\\app\\env.json`: auto approval blocked it: Reading the whole env.json would expose a likely secret, so it needs a narrower read.',
  'Fix what is named above, then press Retry.',
].join('\n');

describe('a refused turn, in plain words', () => {
  it('names who blocked what, with the path cut to its last part and none of the CLI talk', () => {
    const refusal = parseRefusedTurn(TURN)!;
    expect(refusal.title).toBe('Auto approval blocked a tool call');
    expect(refusal.calls).toEqual([{ call: 'read env.json', why: 'Reading the whole env.json would expose a likely secret, so it needs a narrower read' }]);
    expect(refusalDetail(refusal)).not.toMatch(/Nobody cancelled|Retry|Users/);
  });

  it('counts several calls and drops the engine advice from a policy reason', () => {
    const refusal = parseRefusedTurn([
      'howlness refused 2 tool calls, so the Copilot CLI stopped the turn. Nobody cancelled it.',
      '- `git reset --hard`: it matches "git reset --hard" in the "Always denied" list of the approval settings. Fix: "Allow all" does not override it.',
      '- `rm -rf dist`: auto approval blocked it: it deletes files',
      'Fix what is named above, then press Retry.',
    ].join('\n'))!;
    expect(refusal.title).toBe('2 tool calls were blocked');
    expect(refusal.calls[0]!.why).not.toContain('Fix:');
    expect(refusalDetail(refusal)).toMatch(/\(\+1 more\)$/);
  });

  it('leaves any other failure alone', () => {
    expect(parseRefusedTurn('The Copilot CLI did not answer session/prompt within 60s')).toBeNull();
    expect(parseRefusalNotice('Session archived.')).toBeNull();
  });

  it('reads the policy and hook warnings too', () => {
    expect(parseRefusalNotice('The approval policy blocked this tool (bash): it matches "rm" in the "Always denied" list.')).toMatchObject({
      title: 'The approval policy blocked a tool call',
      calls: [{ call: 'bash', why: 'It matches "rm" in the "Always denied" list' }],
    });
    expect(parseRefusalNotice('Agentic hook: no force pushes here')).toMatchObject({ title: 'An agentic hook blocked a tool call', calls: [{ why: 'No force pushes here' }] });
  });

  it('shortens only the words that are paths', () => {
    expect(shortCall('`edit /repo/src/a.ts`')).toBe('edit a.ts');
    expect(shortCall('run npm test')).toBe('run npm test');
    expect(shortCall('read C:\\Users\\me\\OneDrive - Critical Techworks\\Desktop\\env.json')).toBe('read env.json');
    expect(shortCall('rm -rf C:\\work files\\dist')).toBe('rm -rf dist');
    expect(shortCall('curl https://example.com/x')).toBe('curl https://example.com/x');
  });
});
