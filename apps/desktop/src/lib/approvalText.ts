import type { Approval, TimelineItem } from '@howlness/protocol';
import { lineDiff, numberRows } from './openspec/textDiff';
import { commandPhrase, patchFiles, stepFiles, stepPhrase } from './stepText';
import { relativeToRoot } from './toolText';

/**
 * What a permission card says: the call in the words the session log uses ("Edit App.test.tsx", "Run the tests"), the
 * change an edit would make as a patch, and the call as it was made for whoever wants to read it.
 */

type ToolItem = Extract<TimelineItem, { kind: 'tool' }>;

/** One file's change, ready for `FileDiff`. */
export interface ApprovalChange { path: string; patch: string }

export interface ApprovalText {
  /** What the call does, in plain words. */
  phrase: string;
  /** Where: the edited file as the session sees it. Empty when the words already say everything. */
  place: string;
  changes: ApprovalChange[];
  /** The shell command, shown under the words. */
  command: string;
  /** The call as it was made, behind "Full details". */
  details: string;
  /** An edit that came without its change: the card says so instead of showing nothing. */
  unsaid: boolean;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const first = (args: Record<string, unknown>, keys: string[]): string | null => {
  for (const key of keys) if (typeof args[key] === 'string') return args[key] as string;
  return null;
};

/** Rows of a before/after pair as one hunk with a few lines of context. */
function patchOf(before: string, after: string): string {
  const rows = numberRows(lineDiff(before === '' ? null : before, after === '' ? null : after));
  const near = rows.map((_, index) => rows.slice(Math.max(0, index - 3), index + 4).some((row) => row.type !== 'eq'));
  const kept = rows.filter((_, index) => near[index]);
  if (!kept.length) return '';
  const sign = { eq: ' ', del: '-', add: '+' } as const;
  // The line numbers of a replaced fragment are not the file's, so no position is claimed.
  return `@@ -1 +1 @@\n${kept.map((row) => sign[row.type] + row.text).join('\n')}`;
}

/** The files of a `*** Begin Patch` text, each with its own lines as a patch. */
function patchChanges(patch: string): ApprovalChange[] {
  const out: ApprovalChange[] = [];
  for (const line of patch.split('\n')) {
    const head = /^\*\*\* (?:Update|Add|Delete) File: (.+?)\s*$/.exec(line);
    if (head) out.push({ path: head[1]!, patch: '@@ -1 +1 @@' });
    else if (out.length && !line.startsWith('***') && /^[ +-]/.test(line)) out[out.length - 1]!.patch += `\n${line}`;
  }
  return out.filter((change) => change.patch.includes('\n'));
}

/** What an edit would change. Copilot sends a real diff, a patch, or the old and new text; PI sends the texts. */
export function approvalChanges(args: Record<string, unknown>, path: string): ApprovalChange[] {
  const diff = text(args.diff).replace(/\r\n/g, '\n');
  if (/^@@ /m.test(diff)) return [{ path, patch: diff.trim() }];
  const patch = text(args.patch) || text(args.input);
  if (patch.includes('*** Begin Patch')) return patchChanges(patch.replace(/\r\n/g, '\n'));
  const edits = Array.isArray(args.edits) ? args.edits.filter((edit): edit is Record<string, unknown> => !!edit && typeof edit === 'object') : [args];
  const changes = edits.map((edit) => {
    const after = first(edit, ['newText', 'new_str', 'new_string']);
    if (after === null) return '';
    return patchOf(first(edit, ['oldText', 'old_str', 'old_string']) ?? '', after);
  }).filter(Boolean);
  if (changes.length) return [{ path, patch: changes.join('\n') }];
  const whole = first(args, ['file_text', 'content']);
  return whole ? [{ path, patch: patchOf('', whole.replace(/\n$/, '')) }] : [];
}

export function approvalText(approval: Pick<Approval, 'toolName' | 'title' | 'args' | 'callId' | 'createdAt'>, root = ''): ApprovalText {
  const args = (approval.args && typeof approval.args === 'object' && !Array.isArray(approval.args) ? approval.args : {}) as Record<string, unknown>;
  const item: ToolItem = { kind: 'tool', id: approval.callId, at: approval.createdAt, callId: approval.callId, name: approval.toolName, title: approval.title, args };
  const files = stepFiles(item);
  const command = text(args.command);
  const edits = ['edit', 'write', 'multiedit', 'apply_patch'].includes(approval.toolName);
  const changes = edits ? approvalChanges(args, files[0]?.path ?? '') : [];
  // The agent wrote its description itself, so on a card that asks for permission the words come from the command.
  const phrase = command ? commandPhrase(relativeToRoot(command, root)) : stepPhrase(item, root);
  const where = files.length === 1 ? relativeToRoot(files[0]!.path, root).replace(/\\/g, '/') : '';
  return {
    phrase,
    place: where && !phrase.endsWith(where) ? where : '',
    changes,
    command,
    details: command ? '' : changes.length ? files.map((file) => file.path).join('\n') : typeof args.path === 'string' && Object.keys(args).length === 1 ? args.path : JSON.stringify(args, null, 2).slice(0, 4000),
    unsaid: edits && changes.length === 0 && patchFiles(text(args.patch) || text(args.input)).length === 0,
  };
}
