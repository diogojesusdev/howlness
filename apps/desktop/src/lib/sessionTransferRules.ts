import type { SessionSummary } from '@howlness/protocol';

/** Whether the rail can offer to move a local session to the shared server. */
export function canMoveToShared(session: Pick<SessionSummary, 'sharedId' | 'archivedAt' | 'parentId' | 'kind'>, ready: boolean): boolean {
  if (!ready || session.sharedId) return false;
  if (session.archivedAt || session.parentId) return false;
  return session.kind !== 'review';
}

/** Decodes a stored file's `data:` URL back to bytes for the other engine. */
export function dataUrlBytes(url: string): Uint8Array<ArrayBuffer> {
  const comma = url.indexOf(',');
  if (comma < 0) throw new Error('The attachment could not be read.');
  const header = url.slice(0, comma);
  const data = url.slice(comma + 1);
  if (!header.includes(';base64')) {
    const encoded = new TextEncoder().encode(decodeURIComponent(data));
    const copy = new Uint8Array(new ArrayBuffer(encoded.length));
    copy.set(encoded);
    return copy;
  }
  const binary = atob(data);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

