import type { TimelineItem } from '@howlness/protocol';
import { markdownPlain } from './markdownText';
import { toolArgText, toolDisplayName } from './toolText';

/** One hit of the in-session search: the `nth` occurrence of the query inside a timeline item's text. */
export interface FindMatch {
  itemId: string;
  /** Position of this hit among the item's own hits, in reading order. */
  nth: number;
}

/** The words of an item as the reader sees them, in reading order. */
export function itemSearchText(item: TimelineItem): string {
  switch (item.kind) {
    case 'user':
    case 'cancelled':
    case 'error':
      return item.text;
    case 'assistant':
    case 'thinking':
      return markdownPlain(item.text);
    case 'tool': {
      const args = toolArgText(item.args);
      const title = item.title || args.split('\n')[0]?.slice(0, 160) || '';
      return [toolDisplayName(item.name), title, args, item.resultText ?? ''].filter(Boolean).join('\n');
    }
    case 'question':
      return [item.question.question, item.question.context ?? '', ...item.question.choices.map((choice) => `${choice.label ?? ''}\n${choice.description ?? ''}`), item.question.answer ?? '']
        .filter(Boolean).join('\n');
    case 'secret':
      return [item.request.entries.map((entry) => `${entry.name} ${entry.description}`).join('\n'), (item.request.saved ?? []).join(' ')]
        .filter(Boolean).join('\n');
    case 'approval':
      return [item.approval.title, item.approval.reason ?? ''].filter(Boolean).join('\n');
    case 'subagent':
      return [item.name, item.task, item.text ?? ''].filter(Boolean).join('\n');
    case 'next':
      return item.steps.map((step) => step.label ?? '').join('\n');
    case 'note':
      return item.text;
    case 'config':
      // A setting change is part of what the reader can look up, whether or not its row is expanded.
      return item.changes
        .map((change) => `${change.field} ${change.from ? `${change.from} → ` : ''}${change.to} ${change.applied ? 'applied now' : 'next turn'}`)
        .join('\n');
    default:
      return '';
  }
}

/** Where `needle` starts inside `text`, ignoring case; hits never overlap. */
export function occurrences(text: string, needle: string): number[] {
  if (!needle) return [];
  const haystack = text.toLowerCase();
  const target = needle.toLowerCase();
  const found: number[] = [];
  for (let at = haystack.indexOf(target); at !== -1; at = haystack.indexOf(target, at + target.length)) found.push(at);
  return found;
}

/** Every hit of `query` across the whole transcript, in reading order. */
export function findMatches(items: TimelineItem[], query: string): FindMatch[] {
  const needle = query.trim();
  if (!needle) return [];
  const matches: FindMatch[] = [];
  for (const item of items) {
    const count = occurrences(itemSearchText(item), needle).length;
    for (let nth = 0; nth < count; nth += 1) matches.push({ itemId: item.id, nth });
  }
  return matches;
}

/** The hit after (`step` 1) or before (`step` -1) `index`, wrapping around the ends. */
export function stepIndex(index: number, step: 1 | -1, total: number): number {
  if (total <= 0) return -1;
  return (index + step + total) % total;
}
