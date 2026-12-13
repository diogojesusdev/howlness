import { extractRefs, parseQuote, quotePreview, refFallbackLabel, type AttachmentRef, type PromptRef, type RefInfo } from '@howlness/protocol';
import { api } from './api';

/** Where a reference is looked up: the session (or the repo, for a session not started yet) and its known attachments. */
export interface RefScope {
  scopeId: string | null;
  sessionId: string | null;
  /** Attachments the page already holds, by number: the draft's and the thread's. They win over the engine's answer. */
  attachments: AttachmentRef[];
}

const FRESH_MS = 30_000;

const keyOf = (scope: RefScope, ref: PromptRef) => `${scope.sessionId ?? `scope:${scope.scopeId ?? ''}`}|${ref.kind}:${ref.id}`;

/** What a pasted attachment is as a reference, worked out on the page. */
export function attachmentInfo(ref: PromptRef, attachments: AttachmentRef[]): RefInfo {
  const found = attachments.find((item) => String(item.number) === ref.id);
  if (!found || !found.number) return { ref, ok: false, label: refFallbackLabel(ref), problem: `this session has no attachment #${ref.id}` };
  const kb = found.size < 1024 ? `${found.size} B` : found.size < 1024 * 1024 ? `${(found.size / 1024).toFixed(1)} KB` : `${(found.size / 1024 / 1024).toFixed(1)} MB`;
  return {
    ref,
    ok: true,
    label: `${found.kind === 'image' ? 'image' : 'file'} #${found.number}`,
    detail: `${found.name} · ${found.mime} · ${kb}`,
    attachment: { id: found.id, number: found.number, name: found.name, kind: found.kind, mime: found.mime, size: found.size },
  };
}

/** A quote carries its own text, so nothing needs asking: who said it, a short preview and the full text. */
export function quoteInfo(ref: PromptRef): RefInfo {
  const quote = parseQuote(ref.id);
  return { ref, ok: true, label: `${quote.author} · ${quotePreview(quote.text, 36)}`, detail: quote.text };
}

/**
 * What the chips know about their references: label, detail, whether the target still exists. Asked of the engine in
 * one batch per text change, shared by every chip that names the same thing, and asked again after 30 seconds, so a
 * file that was deleted meanwhile turns into a warning chip.
 */
class RefInfoStore {
  private infos = $state<Record<string, { info: RefInfo; at: number }>>({});
  private inflight = new Set<string>();

  /** The known state of a reference; attachments resolve from the page's own list first. */
  info(scope: RefScope, ref: PromptRef): RefInfo | undefined {
    if (ref.kind === 'att') return attachmentInfo(ref, scope.attachments);
    if (ref.kind === 'quote') return quoteInfo(ref);
    return this.infos[keyOf(scope, ref)]?.info;
  }

  /** Looks up the references of `text` that are unknown or stale. Never throws: a failed lookup leaves the chip as it was. */
  async ensure(scope: RefScope, text: string): Promise<void> {
    if (!scope.scopeId) return;
    const wanted = extractRefs(text).filter((ref) => {
      if (ref.kind === 'att' || ref.kind === 'quote') return false;
      const key = keyOf(scope, ref);
      const known = this.infos[key];
      return !this.inflight.has(key) && (!known || Date.now() - known.at > FRESH_MS);
    });
    if (wanted.length === 0) return;
    for (const ref of wanted) this.inflight.add(keyOf(scope, ref));
    try {
      const answer = await api.post<{ refs: RefInfo[] }>('/api/refs/resolve', { scope: scope.scopeId, session: scope.sessionId, refs: wanted });
      const at = Date.now();
      for (const info of answer.refs) this.infos[keyOf(scope, info.ref)] = { info, at };
    } catch {
      // The chip keeps its fallback label until the next change asks again.
    } finally {
      for (const ref of wanted) this.inflight.delete(keyOf(scope, ref));
    }
  }

  /** Forgets what is known about the scope's references (a file was written, a branch changed). */
  refresh(): void {
    this.infos = {};
  }
}

export const refInfo = new RefInfoStore();
