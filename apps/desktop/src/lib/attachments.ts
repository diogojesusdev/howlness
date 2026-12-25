import type { AttachmentRef } from '@howlness/protocol';
import { api, type ApiClient } from './api';

export const MAX_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/**
 * The attachments a prompt may name, by number: the lists are read in order and the first entry for a number wins, so
 * the draft's own file hides the same file in the thread. A chip says a number (`#2`), which is what a reference is
 * resolved by, so that is the key; a file that was never numbered (uploaded before its session existed) is kept by id.
 */
export function knownAttachments(...lists: ReadonlyArray<readonly AttachmentRef[] | undefined>): AttachmentRef[] {
  const seen = new Set<string>();
  const out: AttachmentRef[] = [];
  for (const list of lists) {
    for (const file of list ?? []) {
      const key = file.number ? `#${file.number}` : `id:${file.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(file);
    }
  }
  return out;
}

export interface AttachmentUpload {
  /** What is attached now: the files that were already there plus the uploaded ones. */
  attachments: AttachmentRef[];
  /** Why a dropped file did not make it, ready to show to the user. */
  rejected: string[];
}

/**
 * Uploads whatever still fits, keeping the dropped order. Files over the cap or
 * a failed upload are reported instead of dropped silently: a drag that appears
 * to do nothing is worse than an explicit error.
 */
export async function uploadAttachments(
  files: FileList | File[] | null,
  current: AttachmentRef[],
  options: { sessionId?: string | null; /** Called once per dropped file, in order: the attachment, or null when it was rejected or failed. */ onEach?: (index: number, attachment: AttachmentRef | null) => void; /** Where the files go; the local engine unless given. */ api?: ApiClient } = {},
): Promise<AttachmentUpload> {
  const result: AttachmentUpload = { attachments: [...current], rejected: [] };
  if (!files) return result;
  const incoming = [...files];
  const room = Math.max(0, MAX_ATTACHMENTS - current.length);
  if (incoming.length > room) {
    const skipped = incoming.length - room;
    result.rejected.push(`Up to ${MAX_ATTACHMENTS} files per message; ${skipped} skipped.`);
  }
  incoming.slice(room).forEach((_, offset) => options.onEach?.(room + offset, null));
  for (const [index, file] of incoming.slice(0, room).entries()) {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      result.rejected.push(`${file.name} is larger than 25 MB.`);
      options.onEach?.(index, null);
      continue;
    }
    try {
      const attachment = await (options.api ?? api).upload(file, options.sessionId);
      result.attachments.push(attachment);
      options.onEach?.(index, attachment);
    } catch (error) {
      result.rejected.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
      options.onEach?.(index, null);
    }
  }
  return result;
}
