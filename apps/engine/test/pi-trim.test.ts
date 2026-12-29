import { describe, expect, it } from 'vitest';
import { applyTrim, COLD_BATCH_CHARS, KEEP_RECENT_CHARS, planTrim, trimExtension, WARM_BATCH_CHARS, type TrimMessage } from '../src/pi/trim.js';

const call = (id: string, name: string, args: unknown): TrimMessage => ({ role: 'assistant', content: [{ type: 'toolCall', id, name, arguments: args }] });
const result = (id: string, size: number, toolName = 'read'): TrimMessage => ({ role: 'toolResult', toolCallId: id, toolName, content: [{ type: 'text', text: 'x'.repeat(size) }] });
const reads = (count: number, size: number, from = 1): TrimMessage[] => Array.from({ length: count }, (_, n) => [call(`c${from + n}`, 'read', { path: `src/f${from + n}.ts` }), result(`c${from + n}`, size)]).flat();
const textOf = (message: TrimMessage): string => (message.content as Array<{ text?: string }>)[0]?.text ?? '';
const size = (messages: TrimMessage[]): number => messages.filter((m) => m.role === 'toolResult').reduce((sum, m) => sum + textOf(m).length, 0);

describe('trimming old tool output in a long PI turn', () => {
  it('leaves a small conversation alone, warm or cold', () => {
    const messages = reads(5, 10_000);
    expect(planTrim(messages, {}, true)).toEqual({ state: {}, spare: 0 });
    expect(planTrim(messages, {}, false)).toEqual({ state: {}, spare: 0 });
  });

  it('trims a small batch when the cache is cold, and only says it could when it is warm', () => {
    const messages = reads(15, 10_000);
    const warm = planTrim(messages, {}, false);
    expect(warm.state).toEqual({});
    expect(warm.spare).toBeGreaterThanOrEqual(COLD_BATCH_CHARS);
    const cold = planTrim(messages, {}, true);
    expect(cold.state.through).toBe('c7');
    const out = applyTrim(messages, cold.state, 's1');
    expect(out).toHaveLength(messages.length);
    expect(size(out)).toBeLessThan(KEEP_RECENT_CHARS + 5000);
    expect(textOf(out[1]!)).toContain('read_session with session_id s1, part=item and item=c1');
    expect(textOf(out.at(-1)!)).toHaveLength(10_000);
    expect(textOf(messages[1]!)).toHaveLength(10_000);
  });

  it('waits for a big batch while the cache is warm, then keeps the prefix still until the next one', () => {
    let messages = reads(25, 10_000);
    const first = planTrim(messages, {}, false);
    expect(first.state.through).toBe('c17');
    expect(170_000).toBeGreaterThanOrEqual(WARM_BATCH_CHARS);
    const before = applyTrim(messages, first.state, 's1');
    messages = [...messages, ...reads(5, 10_000, 28)];
    const next = planTrim(messages, first.state, false);
    expect(next.state).toEqual(first.state);
    expect(applyTrim(messages, next.state, 's1').slice(0, before.length)).toEqual(before);
  });

  it('weighs the rewrite by the prices of the model', () => {
    const words = { role: 'assistant', content: [{ type: 'text', text: 'w'.repeat(300_000) }] };
    const messages = [...reads(18, 10_000), words, ...reads(8, 10_000, 19)];
    expect(planTrim(messages, {}, false, 4).state.through).toBe('c18');
    expect(planTrim(messages, {}, false, 50).state).toEqual({});
  });

  it('never trims a skill, a pinned skill or an answer from the user', () => {
    const messages = [
      call('s', 'read', { path: '.claude/skills/ui/SKILL.md' }), result('s', 20_000),
      call('p', 'pin_skill', { name: 'ui' }), result('p', 20_000, 'pin_skill'),
      call('q', 'ask_user', {}), result('q', 20_000, 'ask_user'),
      ...reads(20, 10_000),
    ];
    const out = applyTrim(messages, planTrim(messages, {}, true).state, 's1');
    expect([1, 3, 5].map((index) => textOf(out[index]!).length)).toEqual([20_000, 20_000, 20_000]);
    expect(textOf(out[7]!)).toContain('left out');
  });

  it('starts over when a compaction removed the messages it had trimmed', () => {
    const messages = reads(3, 5000);
    expect(applyTrim(messages, { through: 'gone' }, 's1')).toBe(messages);
  });
});

describe('the PI extension that trims', () => {
  const run = (enabled: boolean, saved: string[] = []) => {
    let handler: (event: { messages: TrimMessage[] }) => { messages: TrimMessage[] } | undefined = () => undefined;
    let state = {};
    let spare = -1;
    trimExtension({
      sessionId: 's1', enabled: () => enabled, cold: () => true, rewrite: () => undefined, state: () => state,
      save: (next) => { state = next; saved.push(String(next.through)); }, spare: (tokens) => { spare = tokens; },
    })({ on: (_name: string, fn: typeof handler) => { handler = fn; } } as never);
    return { call: (messages: TrimMessage[]) => handler({ messages }), spare: () => spare };
  };

  it('sends the trimmed messages, remembers how far it got, and does nothing when Smart compact is off', () => {
    const messages = reads(15, 10_000);
    const saved: string[] = [];
    const on = run(true, saved);
    expect(size(on.call(messages)!.messages)).toBeLessThan(size(messages));
    expect(size(on.call(messages)!.messages)).toBeLessThan(size(messages));
    expect(saved).toEqual(['c7']);
    expect(on.spare()).toBe(0);
    expect(run(false).call(messages)).toBeUndefined();
    expect(run(true).call(reads(2, 2000))).toBeUndefined();
  });
});
