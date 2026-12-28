import type { TimelineItem } from '@howlness/protocol';
import { transcriptText } from './coordination.js';

/** Why a backend's first prompt carries the chat it never saw. */
export type RecapReason = 'lost' | 'rewound' | 'switch' | 'imported' | 'side';

const WHY: Record<RecapReason, string> = {
  lost: 'The app could not resume your earlier conversation with the user, so you start without it. ',
  rewound: 'The user rewound this conversation to an earlier prompt: everything after it is gone, and you start a fresh conversation from that point. ',
  switch: 'This session was moved here from another backend, so you start without the earlier conversation. ',
  imported: 'This session was copied here from another copy of the chat, so you start without the earlier conversation. ',
  side: 'This is a side chat: a throwaway aside the user opened next to their main session, copied from it at this point. The main session goes on without it and never sees this chat. ',
};

/**
 * The `<previous_conversation>` block a backend gets with its first prompt when its own conversation does not cover
 * what the user sees: the CLI could not resume (or the user rewound to an earlier prompt, or the app moved the session
 * here from the other backend). It carries the end of the visible chat, so the model can read on with `read_session`.
 */
export function previousConversation(input: {
  /** The session id, so the model can read earlier items of the same thread. */
  id: string;
  items: TimelineItem[];
  reason: RecapReason;
  /** Whether the model has howlness's own tools, i.e. whether `read_session` can actually be used for the rest. */
  readsTranscript: boolean;
  /** For a side chat: the main session it was copied from, which the model can read for what happened there since. */
  of?: string | null;
}): string {
  const recap = transcriptText(input.items, { limit: 40 });
  const more = input.readsTranscript ? ` (read_session with session_id ${input.id} and part=transcript reads earlier items)` : '';
  const main = input.reason === 'side' && input.of && input.readsTranscript
    ? `The main session is ${input.of}: read_session with that session_id shows what happened there after the copy. `
    : '';
  return `<previous_conversation>\n${WHY[input.reason]}${main}This is the end of that chat as the user sees it${more}:\n${recap}\n</previous_conversation>\n\n`;
}
