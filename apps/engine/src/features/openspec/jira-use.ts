import fs from 'node:fs';
import path from 'node:path';

/** `proj-123-add-login`, with the date an archived change carries in front. */
const KEYED = /^(?:\d{4}-\d{2}-\d{2}-)?([a-z][a-z0-9]{1,9})-(\d{2,})(?:-|$)/i;
/** First words of a plain change name that a number can follow (`fix-404-page`): never a Jira project. */
const PLAIN = new Set(['add', 'allow', 'bump', 'change', 'drop', 'error', 'fix', 'handle', 'http', 'issue', 'java', 'limit', 'max', 'migrate', 'min', 'move', 'node', 'phase', 'pr', 'release', 'remove', 'return', 'show', 'sprint', 'step', 'support', 'top', 'update', 'upgrade', 'use', 'v']);
const MENTION = /\bjira\b|atlassian\.net/i;
const MAX_READ = 256 * 1024;

/**
 * Whether the team of an OpenSpec root works with Jira. Two signs, both from its own files: its OpenSpec config or
 * project notes name Jira, or two changes carry keys of the same project. One number in one name proves nothing.
 */
export function usesJira(root: string, changes: readonly string[]): boolean {
  const seen = new Map<string, string>();
  for (const name of changes) {
    const match = KEYED.exec(name);
    const project = match?.[1]?.toLowerCase();
    if (!project || PLAIN.has(project)) continue;
    const before = seen.get(project);
    if (before && before !== match![2]) return true;
    seen.set(project, match![2]!);
  }
  return ['config.yaml', 'project.md'].some((file) => {
    try {
      const full = path.join(root, 'openspec', file);
      // Comments of the generated config are examples, not what the team does.
      return fs.statSync(full).size <= MAX_READ && MENTION.test(fs.readFileSync(full, 'utf8').replace(/^\s*#.*$/gm, file === 'config.yaml' ? '' : '$&'));
    } catch {
      return false;
    }
  });
}
