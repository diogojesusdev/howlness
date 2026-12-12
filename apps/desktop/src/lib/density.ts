import type { TimelineItem } from '@howlness/protocol';
import { toolSessions } from './related';

export type Density = 'quiet' | 'normal' | 'verbose';

/** Read-only lookups whose successful result is the file or the search hit, nothing to read twice. */
const QUIET_TOOLS = /^(read|grep|find|ls|glob)|_read|_search|_list/;

/**
 * Whether the view density hides a timeline row. Quiet and normal hide the same noise (reasoning, compaction,
 * successful read-only lookups); verbose hides nothing. The proposed next steps (`next`), the `links` card and the
 * session tools that carry a session card (`read_session`...) are never noise: they are how the reader carries on, so
 * every density shows them.
 */
export function isQuietItem(item: TimelineItem, density: Density): boolean {
  if (density === 'verbose') return false;
  switch (item.kind) {
    case 'thinking':
    case 'compaction':
      return true;
    case 'tool': {
      const pending = item.ok === undefined && !item.resultText;
      return item.ok === true && !pending && QUIET_TOOLS.test(item.name) && !toolSessions(item);
    }
    default:
      return false;
  }
}
