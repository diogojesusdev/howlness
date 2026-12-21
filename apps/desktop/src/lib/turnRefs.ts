import type { TimelineItem } from '@howlness/protocol';
import { splitTurn } from './processGroups';
import { LIVE_TURN } from './related';
import { parseRich, type RichBlock } from './rich';

type AssistantItem = Extract<TimelineItem, { kind: 'assistant' }>;

/** The `howl-refs` blocks one assistant message carries, in the order it wrote them. */
export function refsBlocks(text: string): RichBlock[] {
  return parseRich(text).flatMap((segment) => (segment.type === 'block' && segment.block.kind === 'refs' ? [segment.block] : []));
}

/** A block's identity for deduping the same References card written more than once in a turn. */
function refsKey(block: RichBlock): string {
  return JSON.stringify([Object.entries(block.meta).sort(([a], [b]) => a.localeCompare(b)), block.body]);
}

/**
 * The References cards of each turn, placed at the end of its response:
 * - under the turn's last answer item (`answerItemId → blocks`), or
 * - under `LIVE_TURN` at the bottom of the thread when the last turn has no answer yet or work came after its last
 *   answer, mirroring `buildRelated`; ChatView draws it before any hoisted Next steps.
 * Refs blocks are collected from every assistant item of the turn (including replies folded into process groups or
 * lifted prose), the hidden repeated replies are skipped, and identical blocks are kept once, in the order written.
 */
export function buildTurnRefs(items: readonly TimelineItem[], running = false): Map<string, RichBlock[]> {
  const result = new Map<string, RichBlock[]>();
  let start = 0;

  const flush = (end: number, isLast: boolean) => {
    const turn = items.slice(start, end);
    const split = splitTurn(turn, running && isLast);
    const visible = turn.filter((item): item is AssistantItem => item.kind === 'assistant' && !split.repeated.has(item.id));
    const blocks: RichBlock[] = [];
    const seen = new Set<string>();
    for (const item of visible) {
      const text = split.latest.get(item.id) ?? item.text;
      for (const block of refsBlocks(text)) {
        const key = refsKey(block);
        if (seen.has(key)) continue;
        seen.add(key);
        blocks.push(block);
      }
    }
    if (!blocks.length) return;
    const answerIds = new Set(split.answer.filter((item) => item.kind === 'assistant').map((item) => item.id));
    const lastAnswer = visible.filter((item) => answerIds.has(item.id)).at(-1);
    let key: string | undefined;
    if (lastAnswer) {
      const workAfter = turn.slice(turn.indexOf(lastAnswer) + 1).some((item) => item.kind === 'tool' || item.kind === 'thinking');
      key = isLast && workAfter ? LIVE_TURN : lastAnswer.id;
    } else {
      key = isLast ? LIVE_TURN : visible.at(-1)?.id;
    }
    if (key) result.set(key, blocks);
  };

  items.forEach((item, index) => {
    if (item.kind !== 'user') return;
    if (index > start) flush(index, false);
    start = index;
  });
  if (start < items.length) flush(items.length, true);
  return result;
}
