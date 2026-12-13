import type { AttachmentRef } from '@howlness/protocol';
import { api } from './api';

export const MAX_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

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
  options: { sessionId?: string | null; /** Called once per dropped file, in order: the attachment, or null when it was rejected or failed. */ onEach?: (index: number, attachment: AttachmentRef | null) => void } = {},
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
      const attachment = await api.upload(file, options.sessionId);
      result.attachments.push(attachment);
      options.onEach?.(index, attachment);
    } catch (error) {
      result.rejected.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
      options.onEach?.(index, null);
    }
  }
  return result;
}
