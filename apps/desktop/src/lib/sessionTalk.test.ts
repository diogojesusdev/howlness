import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { toChapters } from './chapters';
import { groupTimeline } from './processGroups';
import { newsKind, newsText, newsVerb, quotedMessage, talkAnswers, talkKind, talkOut } from './sessionTalk';

let n = 0;
const base = () => ({ id: `i${(n += 1)}`, at: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString() });
type Tool = Extract<TimelineItem, { kind: 'tool' }>;
const tool = (name: string, args: unknown, resultText = 'ok', ok = true): Tool => ({ kind: 'tool', ...base(), callId: 'c', name, title: name, args, ok, resultText });
const user = (text = 'go', extra: object = {}): TimelineItem => ({ kind: 'user', ...base(), text, ...extra });
const say = (text: string): TimelineItem => ({ kind: 'assistant', ...base(), text });
const report = (id: string, how: string, last: string) => `howlness: The session "It failed" (\`${id}\`) ${how}.\n\nIts last message:\n${last.split('\n').map((line) => `> ${line}`).join('\n')}\n\nDIGEST`;
const from = (id: string, text: string): TimelineItem => user(text, { from: 'app', sender: { sessionId: id, title: id } });
const send = (id: string, text = 'By order or by number?') => tool('mcp__howlness__message_session', { session_id: id, text, notify_me: true }, 'Message sent. When that session ends the turn that handles your message, its last message arrives as your next message; end your turn.');

const kinds = (items: TimelineItem[], running = false) => toChapters(groupTimeline(items, running, true)).map((entry) => (entry.kind === 'item' ? entry.item.kind : entry.kind));

describe('messages between sessions in the log', () => {
  it('are entries of their own, after the steps around them', () => {
    const entries = toChapters(groupTimeline([user(), say("I'll rename it."), tool('edit', { path: 'a.ts' }), send('s1'), say("Refunds use the number. Now I'll run the tests."), tool('bash', { command: 'npm test' }), say('Done.')], false, true));
    expect(entries.map((entry) => entry.kind)).toEqual(['item', 'chapter', 'talk', 'chapter', 'item']);
    expect(entries[1]).toMatchObject({ steps: 1 });
    expect(entries[2]).toMatchObject({ found: 'Refunds use the number.' });
  });

  it('stand alone when nothing else was done, with the note that led to them inside', () => {
    const items = [user(), say("I'll ask Refunds."), send('s1'), say('Asked.')];
    const entries = toChapters(groupTimeline(items, false, true));
    expect(entries.map((entry) => entry.kind)).toEqual(['item', 'talk', 'item']);
    expect(entries[1]).toMatchObject({ items: [{ kind: 'assistant' }] });
  });

  it('stay a failed step when they were refused, and a step while they are sent', () => {
    expect(kinds([user(), tool('message_session', { session_id: 's1', text: 'x' }, 'Could not message that session: gone.'), say('Done.')])).toEqual(['user', 'chapter', 'assistant']);
    expect(talkKind({ ...send('s1'), ok: undefined, resultText: undefined })).toBeNull();
  });

  it('knows who a call went to and whether the answer comes by itself', () => {
    expect(talkOut(send('howlness://session/s1'))).toMatchObject({ kind: 'message', to: 's1', hearsBack: true });
    expect(talkOut(tool('start_session', { prompt: 'Write it', title: 'Release notes' }, 'Started session s2. It works in the background; read_session or wait_for_session follow it.')))
      .toMatchObject({ kind: 'start', to: 's2', toName: 'Release notes', text: 'Write it', hearsBack: false });
    expect(talkOut(tool('message_workspace_master', { text: 'x' }, 'Message sent.'))).toMatchObject({ toName: 'Workspace Master' });
  });
});

describe('talkAnswers', () => {
  it('pairs a message with the first thing its session said after it', () => {
    const [one, two] = [send('s1'), send('s2')];
    const answers = talkAnswers([from('s1', report('s1', 'finished its turn', 'Too early')), one, two, from('s2', report('s2', 'finished its turn', 'Two')),
      user('By number.', { from: 'session', sender: { sessionId: 's1', title: 's1' } }), from('s1', report('s1', 'finished its turn', 'Later'))]);
    expect(answers.get(one.id)?.text).toBe('By number.');
    expect(answers.get(two.id)?.text).toBe('Two');
  });

  it('takes the answer from a wait, and none from a session that said nothing', () => {
    const [one, two] = [send('s1'), send('s2')];
    const wait = { ...tool('wait_for_session', { session_id: 's1' }, 'It is idle.\n\nIts last message:\n> By number.\n> Both places.'), durationMs: 5000 };
    const answers = talkAnswers([one, wait, two, from('s2', report('s2', 'finished its turn', '(it wrote no final message)'))]);
    expect(answers.get(one.id)).toEqual({ text: 'By number.\nBoth places.', at: new Date(Date.parse(wait.at) + 5000).toISOString() });
    expect(answers.has(two.id)).toBe(false);
  });
});

describe('notifications', () => {
  it('says what happened, whatever the title holds', () => {
    expect(newsKind(report('a', 'finished its turn', 'x'))).toBe('finished');
    expect(newsKind(report('a', 'failed: 503', 'x'))).toBe('failed');
    expect(newsKind(report('a', "stopped and waits for the user's answer", 'x'))).toBe('waits');
    expect(newsKind('howlness: the background command "Dev server" failed with exit code 1 after 3 s.')).toBe('failed');
    expect(newsVerb([report('a', 'finished its turn', 'x'), report('b', 'failed: y', 'x')])).toBe('sent word');
  });

  it('shows only what the other session said', () => {
    expect(quotedMessage(report('a', 'finished its turn', 'Done.\n\nAll pass.'))).toBe('Done.\n\nAll pass.');
    expect(newsText('howlness: The session "A" (`a`) asks you to decide, and it is paused until you answer.\n\nQuestion q1: Which name?\n\nContext:\nx')).toBe('Which name?');
  });
});
