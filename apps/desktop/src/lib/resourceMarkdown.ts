import type { ResourceRef } from './resourceView.svelte';

export function resourceQuery(ref: ResourceRef): string {
  const query = new URLSearchParams({ kind: ref.kind, name: ref.name, cwd: ref.cwd ?? '' });
  if (ref.scopeId) query.set('scopeId', ref.scopeId);
  return query.toString();
}

/** A skill or agent file starts with a frontmatter block: shown as a code block so it reads as the header it is. */
export function withFrontmatterBlock(markdown: string): string {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(markdown);
  if (!match) return markdown;
  return `\`\`\`yaml\n${match[1]}\n\`\`\`\n\n${markdown.slice(match[0].length)}`;
}
