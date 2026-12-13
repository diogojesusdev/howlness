import type { ResourceKind } from '@howlness/protocol';
import { api } from './api';
import { store } from './store.svelte';

/** What names one skill, agent or MCP server to the engine: it resolves the file itself, the page never sends a path. */
export interface ResourceRef {
  kind: ResourceKind;
  name: string;
  /** The folder skills and agents are listed for; a workspace's own folder on a workspace page. */
  cwd?: string;
  scopeId?: string | null;
}

/** The one read-only viewer of the app: any "view" button sets this and `ResourceViewer` (mounted once) shows it. */
let viewing = $state<ResourceRef | null>(null);

export function resourceViewing(): ResourceRef | null {
  return viewing;
}

export function viewResource(ref: ResourceRef): void {
  viewing = ref;
}

export function closeResourceView(): void {
  viewing = null;
}

/** Shows the folder that holds it in the file explorer; a failure is a toast, as for every other open action. */
export async function openResourceFolder(ref: ResourceRef): Promise<void> {
  try {
    await api.post('/api/resources/open', { kind: ref.kind, name: ref.name, cwd: ref.cwd ?? '', scopeId: ref.scopeId ?? null });
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}
