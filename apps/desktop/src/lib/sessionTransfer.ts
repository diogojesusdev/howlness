import type { AttachmentRef, SessionBundle, SessionSummary } from '@howlness/protocol';
import { api } from './api';
import { desktop } from './boot';
import { sharedConnection } from './sharedConnection.svelte';
import { sharedStore } from './sharedStore.svelte';
import { dataUrlBytes } from './sessionTransferRules';

/** Moves a local session's history to the shared server and leaves its local row pointing there. */
export async function moveSessionToShared(sessionId: string): Promise<SessionSummary> {
  const bridge = desktop()?.headless;
  if (!bridge) throw new Error('Open the Howlness desktop app to connect to a shared server.');
  if (!sharedConnection.ready) throw new Error('Connect to the shared server first.');
  const bundle = await api.get<SessionBundle>(`/api/sessions/${encodeURIComponent(sessionId)}/export`);
  const attachments: AttachmentRef[] = [];
  for (const ref of bundle.attachments) {
    const response = await fetch(api.attachmentUrl(ref.id));
    if (!response.ok) throw new Error(`The attachment “${ref.name}” could not be read.`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    attachments.push(await bridge.upload(ref.name, ref.mime, bytes));
  }
  const imported = await bridge.request<{ session: SessionSummary }>('POST', '/api/sessions/import', { bundle, attachments });
  await api.post<{ session: SessionSummary }>(`/api/sessions/${encodeURIComponent(sessionId)}/shared`, { sharedId: imported.session.id });
  await sharedConnection.refresh().catch(() => undefined);
  return imported.session;
}

/** Copies a shared session into this computer's No workspace scope, leaving the shared session untouched. */
export async function duplicateSharedToLocal(sessionId: string): Promise<SessionSummary> {
  const bridge = desktop()?.headless;
  if (!bridge) throw new Error('Open the Howlness desktop app to read the shared session.');
  const bundle = await sharedStore.api.get<SessionBundle>(`/api/sessions/${encodeURIComponent(sessionId)}/export`);
  const attachments: AttachmentRef[] = [];
  for (const ref of bundle.attachments) {
    const url = await bridge.attachment(ref.id);
    const bytes = dataUrlBytes(url);
    const file = new File([bytes], ref.name, { type: ref.mime || 'application/octet-stream' });
    attachments.push(await api.upload(file));
  }
  const imported = await api.post<{ session: SessionSummary }>('/api/sessions/import', { bundle, attachments });
  return imported.session;
}
