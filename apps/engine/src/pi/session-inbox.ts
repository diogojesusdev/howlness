import type { AgentSession } from '@earendil-works/pi-coding-agent';

export const SESSION_INBOX_MESSAGE = 'howlness-session-inbox';

/** Leave human steering alone if PI settles or aborts before picking up the private message. */
export function withdrawInboxSteer(session: AgentSession, id: string): void {
  const agent = session.agent;
  const mode = agent.steeringMode;
  agent.steeringMode = 'all';
  try {
    const next = agent.peekQueuedMessages();
    const remaining = next.filter((message) => message.role !== 'custom'
      || message.customType !== SESSION_INBOX_MESSAGE || message.details !== id);
    if (remaining.length === next.length) return;
    // An inbox message can only be in the steering queue, so this snapshot cannot contain follow-ups.
    agent.clearSteeringQueue();
    for (const message of remaining) agent.steer(message);
  } finally {
    agent.steeringMode = mode;
  }
}
