import type { TimelineItem } from '@howlness/protocol';
import type { IconName } from './icons';
import type { InternalTarget } from './internalLinks';

/** A place in the app a tool call worked on: its name for a button, and where the button goes. */
export interface ToolTarget {
  label: string;
  icon: IconName;
  target: InternalTarget;
}

const FILE_TOOLS = new Set(['read', 'edit', 'write', 'read_file', 'edit_file', 'write_file', 'multiedit', 'notebookedit']);
const ARTIFACT_TOOLS = new Set(['read_artifacts', 'publish_artifact', 'update_artifact']);

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null);

/** The path relative to the session's folder: an absolute path inside it is cut, one outside it stays whole. */
function relativePath(path: string, root: string): string {
  const flat = path.replace(/\\/g, '/');
  const base = root.replace(/\\/g, '/').replace(/\/+$/, '');
  if (base && flat.toLowerCase().startsWith(`${base.toLowerCase()}/`)) return flat.slice(base.length + 1);
  return flat.replace(/^\.\//, '');
}

/**
 * What a call to a file or artifact tool touched, as a button's label and destination; null for any other tool, or
 * when the call names nothing (listing every artifact, a call still missing its path).
 */
export function toolTarget(item: Extract<TimelineItem, { kind: 'tool' }>, root = ''): ToolTarget | null {
  const args = (item.args && typeof item.args === 'object' ? item.args : {}) as Record<string, unknown>;
  const name = item.name.toLowerCase().replace(/^.*__/, '');
  if (ARTIFACT_TOOLS.has(name)) {
    const id = text(args.id) || /\bid (art_\w+)/.exec(item.resultText ?? '')?.[1] || '';
    if (!id) return null;
    const title = /^# (.+?) \(id /m.exec(item.resultText ?? '')?.[1] ?? text(args.title);
    return { label: title || id, icon: 'artifact', target: { kind: 'artifact', id } };
  }
  if (FILE_TOOLS.has(name)) {
    const path = text(args.path) || text(args.file_path) || text(args.filePath);
    if (!path) return null;
    const rel = relativePath(path, root);
    const from = count(args.offset);
    const limit = count(args.limit);
    return {
      label: rel.split('/').filter(Boolean).pop() ?? rel,
      icon: 'file-text',
      target: { kind: 'file', path: rel, from, to: from && limit ? from + limit - 1 : null },
    };
  }
  return null;
}
