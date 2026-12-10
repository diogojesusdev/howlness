/**
 * The one-line gist of a block of reasoning: models write it as a run of
 * "**Heading**" lines each followed by a paragraph, so the last heading says
 * what the agent is on now, and the count says how much there is behind it.
 */
export interface ThinkingGist {
  /** The latest heading, or the first words when the text has none. */
  title: string;
  /** How many headed steps the text has (0 when it has none). */
  steps: number;
}

const HEADING = /^\s*\*\*([^*\n][^\n]*?)\*\*\s*$/gm;

export function thinkingGist(text: string): ThinkingGist {
  const headings = [...text.matchAll(HEADING)].map((match) => match[1].trim()).filter(Boolean);
  if (headings.length > 0) return { title: headings[headings.length - 1], steps: headings.length };
  const flat = text.replace(/\s+/g, ' ').trim();
  const title = flat.length > 80 ? `${flat.slice(0, 80).trimEnd()}…` : flat;
  return { title, steps: 0 };
}
