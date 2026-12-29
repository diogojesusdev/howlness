import { describe, expect, it } from 'vitest';
import type { SessionPlan, TimelineItem } from '@howlness/protocol';
import { LEAD_COLD_IDLE_MS, LEAD_COLD_TOKENS, LEAD_WARM_TOKENS, NORMAL_COLD_IDLE_MS, NORMAL_COLD_TOKENS, rolloverReason } from '../src/rollover.js';
import { ROLLOVER_OPENING_MAX, ROLLOVER_TURNS_MAX, previousConversation } from '../src/recap.js';

const now = Date.parse('2026-12-17T12:00:00.000Z');
const endedAgo = (ms: number): string => new Date(now - ms).toISOString();
const base = { lead: false, excluded: false, contextTokens: 0, lastTurnEndedAt: endedAgo(0), hasReply: true, internal: false, now };

describe('when Smart compact starts a fresh context', () => {
  it('lets a lead session roll over cold at 40k after 5 minutes, or warm at 80k', () => {
    const lead = { ...base, lead: true };
    expect(rolloverReason({ ...lead, contextTokens: LEAD_COLD_TOKENS, lastTurnEndedAt: endedAgo(LEAD_COLD_IDLE_MS) })).toBe('cold');
    expect(rolloverReason({ ...lead, contextTokens: LEAD_COLD_TOKENS, lastTurnEndedAt: endedAgo(LEAD_COLD_IDLE_MS - 1) })).toBeNull();
    expect(rolloverReason({ ...lead, contextTokens: LEAD_COLD_TOKENS - 1, lastTurnEndedAt: endedAgo(LEAD_COLD_IDLE_MS * 4) })).toBeNull();
    expect(rolloverReason({ ...lead, contextTokens: LEAD_WARM_TOKENS, lastTurnEndedAt: endedAgo(1000) })).toBe('warm');
  });

  it('lets a normal session roll over only cold: 100k after 10 minutes', () => {
    expect(rolloverReason({ ...base, contextTokens: NORMAL_COLD_TOKENS, lastTurnEndedAt: endedAgo(NORMAL_COLD_IDLE_MS) })).toBe('cold');
    expect(rolloverReason({ ...base, contextTokens: NORMAL_COLD_TOKENS, lastTurnEndedAt: endedAgo(NORMAL_COLD_IDLE_MS - 1) })).toBeNull();
    expect(rolloverReason({ ...base, contextTokens: NORMAL_COLD_TOKENS - 1, lastTurnEndedAt: endedAgo(NORMAL_COLD_IDLE_MS * 3) })).toBeNull();
    expect(rolloverReason({ ...base, contextTokens: 900_000, lastTurnEndedAt: endedAgo(NORMAL_COLD_IDLE_MS - 1) })).toBeNull();
  });

  it('never rolls over when it is off, excluded, internal, empty or has never finished a turn', () => {
    const due = { ...base, lead: true, contextTokens: LEAD_WARM_TOKENS };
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
    expect(block).toContain('The latest 6 turns');
    expect(block).toContain('user: Request 12');
    expect(block).not.toContain('user: Request 5\n');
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
    expect(block.length).toBeLessThan(ROLLOVER_TURNS_MAX + ROLLOVER_OPENING_MAX + 3000);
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
    expect(block).not.toContain('skills/ui/SKILL.md');
    expect(block).not.toContain('src/app.ts');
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
