<script lang="ts">
import type { Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import Markdown from '../components/Markdown.svelte';
import ArtifactDoc from './ArtifactDoc.svelte';
import Spinner from '../components/Spinner.svelte';
import { fileFind } from '../fileFind.svelte';

/** A document over the Sessions tab: a code review, the env runbook or a service log. */
let { title, subtitle = null, text, markdown = true, loading = false, error = null, edit = null, actions, onClose }: {
  title: string;
  subtitle?: string | null;
  text: string;
  markdown?: boolean;
  loading?: boolean;
  error?: string | null;
  /** Extra buttons in the header, before Close (the runbook's Regenerate with AI). */
  actions?: Snippet;
  /** The document is editable here (the runbook): its version, how it is saved and reloaded. */
  edit?: { etag: string; save: (text: string, etag: string, force: boolean) => Promise<{ etag: string }>; reload: () => Promise<void> } | null;
  onClose: () => void;
} = $props();

let unsaved = $state(false);
function close() {
  if (unsaved && !window.confirm('Close without saving your edits?')) return;
  onClose();
}
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') close(); }} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) close(); }}>
  <div class="hl-modal os-dialog os-artifact-overlay" role="dialog" aria-modal="true" aria-label={title} use:fileFind={{ key: title, content: '.hl-modal-body' }}>
    <header class="hl-modal-head">
      <Icon name="file-text" size={14} />
      <h2>{title}{#if subtitle} <span class="os-id">{subtitle}</span>{/if}</h2>
      {@render actions?.()}
      <IconButton icon="x" label="Close" onclick={close} />
    </header>
    <div class="hl-modal-body">
      {#if loading}
        <p class="ws-faint small"><Spinner size={11} /> Reading…</p>
      {:else if error}
        <div class="os-banner err" role="alert">{error}</div>
      {:else if edit}
        <ArtifactDoc doc={{ path: title, text, etag: edit.etag, editable: true }} {markdown} saver={edit.save} onConflict={edit.reload} onDirty={(value) => (unsaved = value)} />
      {:else if markdown}
        <Markdown {text} />
      {:else}
        <pre class="os-log-text">{text}</pre>
      {/if}
    </div>
  </div>
</div>
