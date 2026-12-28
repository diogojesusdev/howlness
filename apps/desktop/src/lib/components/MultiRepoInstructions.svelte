<script lang="ts">
import type { Scope } from '@howlness/protocol';
import { api } from '../api';
import TextOverlay from '../openspec/TextOverlay.svelte';

/**
 * The shared instructions of a multi-repo workspace (ADR-0062), edited in the same document overlay as a runbook. The
 * engine keeps a generated block (the repos and what each is for) up to date inside it; everything else is the user's.
 */
let { group, onClose }: { group: Scope; onClose: () => void } = $props();

type Doc = { text: string; etag: string; path: string };
let doc = $state<Doc | null>(null);
let error = $state<string | null>(null);

async function load(): Promise<void> {
  try {
    doc = await api.get<Doc>(`/api/scopes/${group.id}/instructions`);
    error = null;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }
}

async function save(text: string, etag: string, force: boolean): Promise<{ etag: string }> {
  const saved = await api.put<Doc>(`/api/scopes/${group.id}/instructions`, { text, etag, force });
  doc = saved;
  return { etag: saved.etag };
}

void load();
</script>

<TextOverlay title="Workspace instructions" subtitle={`${group.label} · every session here reads this`} text={doc?.text ?? ''}
  loading={!doc && !error} {error} edit={doc ? { etag: doc.etag, save, reload: load } : null} {onClose} />
