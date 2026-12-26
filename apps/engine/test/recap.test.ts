import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { previousConversation } from '../src/recap.js';

const at = '2026-12-17T10:00:00.000Z';
const items: TimelineItem[] = [
  { kind: 'user', id: 'u1', at, text: 'Add a retry to the uploader' },
  { kind: 'assistant', id: 'a1', at, text: 'The retry is in place.' },
];

describe('the recap a backend gets with its first prompt', () => {
  it('says why it starts without the chat, and carries the end of it', () => {
    const block = previousConversation({ id: 's1', items, reason: 'switch', readsTranscript: true });
    expect(block.startsWith('<previous_conversation>\n')).toBe(true);
    expect(block.endsWith('</previous_conversation>\n\n')).toBe(true);
    expect(block).toContain('moved here from another backend');
    expect(block).toContain('read_session with session_id s1 and part=transcript');
    expect(block).toContain('user: Add a retry to the uploader');
    expect(block).toContain('assistant: The retry is in place.');
  });

  it('names the reason it was really sent: a lost resume, a rewind, or a move', () => {
    expect(previousConversation({ id: 's1', items, reason: 'lost', readsTranscript: false })).toContain('could not resume');
    expect(previousConversation({ id: 's1', items, reason: 'rewound', readsTranscript: false })).toContain('rewound');
    expect(previousConversation({ id: 's1', items, reason: 'switch', readsTranscript: false })).toContain('moved here');
    expect(previousConversation({ id: 's1', items, reason: 'imported', readsTranscript: false })).toContain('copied here from another copy');
  });

  it('only points at read_session when the model can call it', () => {
    expect(previousConversation({ id: 's1', items, reason: 'lost', readsTranscript: true })).toContain('read_session');
    expect(previousConversation({ id: 's1', items, reason: 'lost', readsTranscript: false })).not.toContain('read_session');
  });
});
