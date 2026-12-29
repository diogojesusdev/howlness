import { describe, expect, it } from 'vitest';
import type { SessionPlan, TimelineItem } from '@howlness/protocol';
import { cacheLifetime, COLD_GROWTH_TOKENS, DEFAULT_BASE_TOKENS, DEFAULT_CACHE_MS, rolloverReason, WARM_GROWTH_TOKENS } from '../src/rollover.js';
import { itemText, READ_FULL_MAX } from '../src/coordination.js';
import { cacheOfLines } from '../src/copilot/credits.js';
import { ROLLOVER_OPENING_MAX, ROLLOVER_TURNS_MAX, previousConversation } from '../src/recap.js';

const now = Date.parse('2026-12-17T12:00:00.000Z');
const endedAgo = (ms: number): string => new Date(now - ms).toISOString();
const MIN = 60_000;
const base = {
  excluded: false, contextTokens: 0, baseTokens: 53_000, contextWindow: null, cacheExpiresAt: null, cacheMs: DEFAULT_CACHE_MS,
  lastTurnEndedAt: endedAgo(0), hasReply: true, internal: false, now,
};

describe('when Smart compact starts a fresh context', () => {
  it('counts growth above the size a session starts with, not the total', () => {
    const cold = { ...base, lastTurnEndedAt: endedAgo(DEFAULT_CACHE_MS) };
    // 60k tokens, of which 53k are instructions and tools: nothing to shed, however long the break.
    expect(rolloverReason({ ...cold, contextTokens: 60_000, lastTurnEndedAt: endedAgo(600 * MIN) })).toBeNull();
    expect(rolloverReason({ ...cold, contextTokens: 53_000 + COLD_GROWTH_TOKENS - 1 })).toBeNull();
    expect(rolloverReason({ ...cold, contextTokens: 53_000 + COLD_GROWTH_TOKENS })).toBe('cold');
    expect(rolloverReason({ ...cold, baseTokens: null, contextTokens: DEFAULT_BASE_TOKENS + COLD_GROWTH_TOKENS })).toBe('cold');
  });

  it('leaves a warm context alone until the saving pays for writing a new one', () => {
    const warm = { ...base, lastTurnEndedAt: endedAgo(MIN) };
    expect(rolloverReason({ ...warm, contextTokens: 100_000 })).toBeNull();
    expect(rolloverReason({ ...warm, contextTokens: 53_000 + WARM_GROWTH_TOKENS })).toBe('warm');
    // Close to the window, where the backend would pay a model for a summary.
    expect(rolloverReason({ ...warm, contextTokens: 150_000, contextWindow: 200_000 })).toBe('warm');
    expect(rolloverReason({ ...warm, contextTokens: 149_000, contextWindow: 200_000 })).toBeNull();
    expect(rolloverReason({ ...warm, contextTokens: 60_000, contextWindow: 64_000 })).toBeNull();
  });

  it('knows when the cache is cold: from the backend when it says, else by the model', () => {
    const big = { ...base, contextTokens: 120_000 };
    expect(rolloverReason({ ...big, lastTurnEndedAt: endedAgo(20 * MIN), cacheExpiresAt: now + MIN })).toBeNull();
    expect(rolloverReason({ ...big, lastTurnEndedAt: endedAgo(MIN), cacheExpiresAt: now - 1 })).toBe('cold');
    const deepseek = { ...big, cacheMs: cacheLifetime('openrouter/deepseek/deepseek-v4.1-flash-1017') };
    expect(rolloverReason({ ...deepseek, lastTurnEndedAt: endedAgo(30 * MIN) })).toBeNull();
    expect(rolloverReason({ ...deepseek, lastTurnEndedAt: endedAgo(180 * MIN) })).toBe('cold');
    expect(cacheLifetime('copilot/claude-sonnet-5.5')).toBe(DEFAULT_CACHE_MS);
  });

  it('never rolls over when it is off, excluded, internal, empty or has never finished a turn', () => {
    const due = { ...base, contextTokens: 300_000 };
    expect(rolloverReason(due)).toBe('warm');
    expect(rolloverReason({ ...due, smartCompact: false })).toBeNull();
    expect(rolloverReason({ ...due, smartCompact: true })).toBe('warm');
    expect(rolloverReason({ ...due, excluded: true })).toBeNull();
    expect(rolloverReason({ ...due, internal: true })).toBeNull();
    expect(rolloverReason({ ...due, hasReply: false })).toBeNull();
    expect(rolloverReason({ ...due, lastTurnEndedAt: null })).toBeNull();
    expect(rolloverReason({ ...due, lastTurnEndedAt: 'not a date' })).toBeNull();
  });
});

const at = '2026-12-17T10:00:00.000Z';
const user = (n: number, text = `Request ${n}`): TimelineItem => ({ kind: 'user', id: `u${n}`, at, text });
const reply = (n: number, text = `Answer ${n}`): TimelineItem => ({ kind: 'assistant', id: `a${n}`, at, text });
const tool = (n: number, name: string, args: unknown, resultText: string): TimelineItem => ({ kind: 'tool', id: `t${n}`, at, callId: `c${n}`, name, title: name, args, resultText, ok: true });
const recap = (items: TimelineItem[], plan?: SessionPlan, readsTranscript = true): string => previousConversation({ id: 's1', items, reason: 'rollover', readsTranscript, plan });

describe('the recap of a rollover', () => {
  it('carries the conversation without tool calls, their output or howlness reminders', () => {
    const items: TimelineItem[] = [
      user(1, 'Add a retry to the uploader'),
      tool(1, 'read', { path: 'src/up.ts' }, 'SECRET-TOOL-OUTPUT'),
      reply(1, 'The retry is in place.'),
      { kind: 'user', id: 'r1', at, text: 'INTERNAL-REMINDER', from: 'internal' },
      reply(2, 'Acknowledged the reminder.'),
    ];
    const block = recap(items);
    expect(block).toContain('user: Add a retry to the uploader');
    expect(block).toContain('assistant: The retry is in place.');
    expect(block).not.toContain('SECRET-TOOL-OUTPUT');
    expect(block).not.toContain('INTERNAL-REMINDER');
    expect(block).not.toContain('Acknowledged the reminder.');
    expect(block).toContain('read_session with session_id s1 and part=transcript');
    expect(recap(items, undefined, false)).not.toContain('read_session');
  });

  it('keeps the goal and plan, the opening request and the files touched, so the essence survives', () => {
    const items: TimelineItem[] = [user(1, 'Port the billing service to the new queue')];
    for (let n = 2; n <= 12; n += 1) items.push(reply(n - 1), user(n));
    items.push(tool(1, 'edit', { path: 'src/billing.ts' }, 'ok'), tool(2, 'create', { file_path: 'src/queue.ts' }, 'ok'), reply(12));
    const plan: SessionPlan = {
      goal: { objective: 'Billing runs on the queue', status: 'active', doneWhen: 'tests pass' },
      todos: [{ content: 'Move the consumer', status: 'in_progress' }],
    } as SessionPlan;
    const block = recap(items, plan);
    expect(block).toContain('Billing runs on the queue');
    expect(block).toContain('Move the consumer');
    expect(block).toContain("opening request, earlier than the turns below:\nPort the billing service to the new queue");
    expect(block).toContain('- src/billing.ts');
    expect(block).toContain('- src/queue.ts');
    expect(block).toContain('The latest 8 turns');
    expect(block).toContain('user: Request 12');
    expect(block).not.toContain('user: Request 4\n');
  });

  it('keeps every request and answered question older than the window, and the working notes', () => {
    const items: TimelineItem[] = [user(1, 'Port the billing service')];
    items.push({ kind: 'question', id: 'q1', at, question: { id: 'q1', question: 'Which queue?', answer: 'Use Kafka', answeredAt: at } } as never, reply(1));
    for (let n = 2; n <= 14; n += 1) items.push(user(n), reply(n));
    const block = recap(items, { goal: null, todos: [], notes: 'The staging broker rejects batches over 1 MB.' });
    expect(block).toContain('- Which queue? → Use Kafka');
    expect(block).toContain('do not ask again');
    expect(block).toContain('- Request 3');
    expect(block).toContain('The staging broker rejects batches over 1 MB.');
    expect(block.match(/Request 14/g)).toHaveLength(1);
  });

  it('tells the latest reply in full, names the last tool calls, and finds files in a patch', () => {
    const answer = 'y'.repeat(4500);
    const block = recap([
      user(1, 'Fix it'),
      tool(1, 'apply_patch', { input: '*** Begin Patch\n*** Update File: src/patched.ts\n@@' }, 'SECRET-OUT'),
      tool(2, 'todo_write', {}, 'ok'),
      { ...tool(3, 'bash', { command: 'npm test' }, 'SECRET-OUT'), title: 'npm test', ok: false } as TimelineItem,
      reply(1, answer),
    ]);
    expect(block).toContain(answer);
    expect(block).toContain('- src/patched.ts');
    expect(block).toContain('- bash: npm test (failed)');
    expect(block).not.toContain('todo_write');
    expect(block).not.toContain('SECRET-OUT');
  });

  it('does not repeat the opening request when it is inside the window', () => {
    const block = recap([user(1, 'Only request'), reply(1)]);
    expect(block).not.toContain('opening request');
    expect(block).toContain('user: Only request');
  });

  it('cuts a pasted giant message so it cannot re-bloat the new context', () => {
    const giant = 'x'.repeat(50_000);
    const items: TimelineItem[] = [user(1, giant), reply(1), user(2, giant), reply(2, giant), user(3, 'Short')];
    for (let n = 4; n <= 9; n += 1) items.push(reply(n), user(n, giant));
    const block = recap(items);
    expect(block).toContain('(cut, 50000 characters)');
    expect(block.length).toBeLessThan(ROLLOVER_TURNS_MAX + ROLLOVER_OPENING_MAX + 5000);
  });

  it('lists the docs it read as paths only, newest last, capped, without skill files or source files', () => {
    const items: TimelineItem[] = [user(1, 'Start')];
    for (let n = 1; n <= 20; n += 1) items.push(tool(n, 'view', { path: `C:\\repo\\docs\\adr\\${String(n).padStart(4, '0')}-x.md` }, 'DOC-BODY'));
    items.push(
      tool(30, 'read', { file_path: 'C:\\repo\\.github\\instructions\\ts.instructions.md' }, 'DOC-BODY'),
      tool(31, 'read', { path: 'openspec/changes/a/spec' }, 'DOC-BODY'),
      tool(32, 'read', { path: '.claude/skills/ui/SKILL.md' }, 'DOC-BODY'),
      tool(33, 'read', { path: 'src/app.ts' }, 'DOC-BODY'),
      tool(34, 'edit', { path: 'docs/edited.md' }, 'ok'),
      reply(1),
    );
    const block = previousConversation({ id: 's1', items, reason: 'rollover', readsTranscript: true, cwd: 'C:\\repo' });
    const listed = block.split('Reference docs read earlier')[1]!.split('\n\n')[0]!.split('\n').filter((line) => line.startsWith('- '));
    expect(listed).toHaveLength(15);
    expect(listed.slice(-2)).toEqual(['- .github/instructions/ts.instructions.md', '- openspec/changes/a/spec']);
    expect(listed[0]).toBe('- docs/adr/0008-x.md');
    expect(listed.join()).not.toContain('SKILL.md');
    expect(listed.join()).not.toContain('src/app.ts');
    expect(listed).not.toContain('- docs/edited.md');
    expect(block).not.toContain('DOC-BODY');
    expect(recap([user(1), reply(1)])).not.toContain('Reference docs read');
  });

  it('names the skills it loaded before, except those every prompt already carries', () => {
    const items: TimelineItem[] = [
      user(1),
      tool(1, 'skill', { skill: 'code-review' }, 'loaded'),
      tool(2, 'view', { path: '/home/me/.copilot/skills/writing/SKILL.md' }, 'BODY'),
      tool(3, 'skill', { skill: 'code-review' }, 'loaded'),
      reply(1),
    ];
    const at2 = '2026-12-17T10:00:00.000Z';
    const block = previousConversation({
      id: 's1', items, reason: 'rollover', readsTranscript: true,
      skillUses: [{ at: at2, name: 'ui', how: 'picked' }, { at: at2, name: 'conventions', how: 'read' }, { at: at2, name: 'conventions', how: 'read' }],
      pickedSkills: ['ui'],
    });
    const line = block.split('\n').find((entry) => entry.startsWith('Skills loaded earlier'))!;
    expect(line).toContain('conventions, code-review, writing.');
    expect(line).not.toMatch(/\bui\b/);
    expect(line).toContain('before editing');
    expect(recap([user(1), reply(1)])).not.toContain('Skills loaded earlier');
  });
});

describe('reading one item back in full', () => {
  it('finds it by index or tool call id, and pages a very long one', () => {
    const long = 'z'.repeat(READ_FULL_MAX + 50);
    const items = [user(1), tool(1, 'bash', { command: 'ls' }, long)];
    expect(itemText(items, '0')).toBe('user: Request 1');
    const first = itemText(items, 'c1');
    expect(first).toContain('tool bash');
    expect(first).toContain(`pass offset=${READ_FULL_MAX}`);
    expect(itemText(items, 'c1', READ_FULL_MAX)).toMatch(/^z+$/);
    expect(itemText(items, '99')).toContain('There is no item');
  });
});

describe('the prompt cache facts of a Copilot log', () => {
  it('takes the first call as the starting size and the last as the expiry, without sub-agents', () => {
    const line = (inputTokens: number, cacheExpiresAt?: string, agentId?: string) => JSON.stringify({ type: 'session.usage_record', data: { usage: { inputTokens, cacheExpiresAt } }, ...(agentId ? { agentId } : {}) });
    expect(cacheOfLines([line(53_000, at), line(90_000, '2026-12-17T11:00:00.000Z'), line(9000, '2026-12-17T12:00:00.000Z', 'a1'), '{"type":"session.usage_record"'])).toEqual({ base: 53_000, expiresAt: Date.parse('2026-12-17T11:00:00.000Z') });
    expect(cacheOfLines([])).toEqual({ base: null, expiresAt: null });
  });
});
