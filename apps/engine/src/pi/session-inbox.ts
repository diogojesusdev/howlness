import type { AgentSession } from '@earendil-works/pi-coding-agent';

export const SESSION_INBOX_MESSAGE = 'howlness-session-inbox';

type PendingMessage = ReturnType<AgentSession['agent']['peekQueuedMessages']>[number];

/** Leave human steering alone if PI settles or aborts before picking up the private message. */
export function withdrawInboxSteer(session: AgentSession, id: string): void {
  withdrawSteer(session, (message) => message.role === 'custom' && message.customType === SESSION_INBOX_MESSAGE && message.details === id);
}

/** Takes back the steering messages that match, leaving the others in order. False when PI no longer holds any. */
export function withdrawSteer(session: AgentSession, matches: (message: PendingMessage) => boolean): boolean {
  const agent = session.agent;
  const mode = agent.steeringMode;
  agent.steeringMode = 'all';
  try {
    const next = agent.peekQueuedMessages();
    const remaining = next.filter((message) => !matches(message));
    if (remaining.length === next.length) return false;
    // Only steering messages are ever matched, so this snapshot cannot contain follow-ups.
    agent.clearSteeringQueue();
    for (const message of remaining) agent.steer(message);
    return true;
  } finally {
    agent.steeringMode = mode;
  }
}
