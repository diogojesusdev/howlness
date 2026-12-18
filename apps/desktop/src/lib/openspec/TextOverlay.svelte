<script lang="ts">
import type { Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import Tab from '../ui/Tab.svelte';
import Markdown from '../components/Markdown.svelte';
import ArtifactDoc from './ArtifactDoc.svelte';
import Spinner from '../components/Spinner.svelte';
import { fileFind } from '../fileFind.svelte';
import type { EnvManifestDoc } from './codeState.svelte';

/** A document over the Sessions tab: a code review, the env runbook or a service log. */
let { title, subtitle = null, text, markdown = true, loading = false, error = null, edit = null, actions, onClose, manifest = null, onManifest, saveManifest }: {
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
  /** The env.json beside a runbook, shown and edited in the same modal behind a quiet Runbook | env.json switch. */
  manifest?: EnvManifestDoc | null;
  /** Reads env.json (when the switch is first used, and again on a version conflict). */
  onManifest?: () => Promise<void> | void;
  saveManifest?: (text: string, etag: string, force: boolean) => Promise<{ etag: string }>;
  onClose: () => void;
} = $props();

type View = 'runbook' | 'env';
let view = $state<View>('runbook');
let unsavedRunbook = $state(false);
let unsavedEnv = $state(false);

function close() {
  if ((unsavedRunbook || unsavedEnv) && !window.confirm('Close without saving your edits?')) return;
  onClose();
}

/** Shows one file of the runbook's folder; env.json is read on the first look (and again after an error). */
function show(next: View): void {
  view = next;
  if (next === 'env' && !manifest?.loading && (!manifest || manifest.error)) void onManifest?.();
}

/**
 * One scroller: the shown document. A wheel anywhere over the overlay (its head, the body's padding,
 * the gutter or the file itself) scrolls the file, never the modal.
 */
function onWheel(event: WheelEvent): void {
  if (event.defaultPrevented || event.ctrlKey) return;
  const modal = event.currentTarget as HTMLElement;
  const target = event.target instanceof Element ? event.target : null;
  const shown = (el: HTMLElement) => el.getClientRects().length > 0;
  // The shown file's own scroller (its text area or Markdown surface), or the pane holding a read-only text.
  const scroller = [...modal.querySelectorAll<HTMLElement>('.os-doc-pane .ce-text, .os-doc-pane .os-md-surface')].find(shown)
    ?? [...modal.querySelectorAll<HTMLElement>('.os-doc-pane')].find(shown);
  if (!scroller || (target && scroller.contains(target))) return;
  if (scroller.scrollHeight <= scroller.clientHeight && scroller.scrollWidth <= scroller.clientWidth) return;
  event.preventDefault();
  scroller.scrollTop += event.deltaY;
  scroller.scrollLeft += event.deltaX;
}
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') close(); }} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) close(); }}>
  <div class="hl-modal os-dialog os-artifact-overlay os-doc-overlay" role="dialog" aria-modal="true" aria-label={title} use:fileFind={{ key: title, content: '.hl-modal-body' }} onwheel={onWheel}>
    <header class="hl-modal-head">
      <Icon name="file-text" size={14} />
      <h2>{title}{#if subtitle} <span class="os-id">{subtitle}{#if edit && view === 'env'} · env.json{/if}</span>{/if}</h2>
      {#if edit}
        <!-- The runbook and the env.json it describes are one folder: one modal, a quiet switch between the two files. -->
        <span class="ws-seg os-doc-switch" role="group" aria-label="File shown">
          <Tab variant="panel" selected={view === 'runbook'} aria-pressed={view === 'runbook'} onclick={() => show('runbook')}>Runbook</Tab>
          <Tab variant="panel" selected={view === 'env'} aria-pressed={view === 'env'} onclick={() => show('env')}>env.json</Tab>
        </span>
      {/if}
      {@render actions?.()}
      <IconButton icon="x" label="Close" onclick={close} />
    </header>
    <div class="hl-modal-body">
      {#if loading}
        <div class="os-doc-pane"><p class="ws-faint small"><Spinner size={11} /> Reading…</p></div>
      {:else if error}
        <div class="os-doc-pane"><div class="os-banner err" role="alert">{error}</div></div>
      {:else if edit}
        <!-- Both files stay mounted so a draft in one survives a look at the other; only the shown one takes the room. -->
        <div class="os-doc-pane" style:display={view === 'runbook' ? null : 'none'}>
          <ArtifactDoc doc={{ path: title, text, etag: edit.etag, editable: true }} {markdown} saver={edit.save} onConflict={edit.reload} onDirty={(value) => (unsavedRunbook = value)} />
        </div>
        <div class="os-doc-pane" style:display={view === 'env' ? null : 'none'}>
          {#if manifest?.loading || (!manifest && view === 'env')}
            <p class="ws-faint small"><Spinner size={11} /> Reading env.json…</p>
          {:else if manifest?.error}
            <div class="os-banner err" role="alert">{manifest.error}</div>
          {:else if manifest}
            <ArtifactDoc doc={{ path: 'env.json', text: manifest.text, etag: manifest.etag, editable: true }} markdown={false} saver={saveManifest} onConflict={onManifest} onDirty={(value) => (unsavedEnv = value)} />
          {/if}
        </div>
      {:else if markdown}
        <div class="os-doc-pane"><Markdown {text} /></div>
      {:else}
        <div class="os-doc-pane"><pre class="os-log-text">{text}</pre></div>
      {/if}
    </div>
  </div>
</div>

<style>
  /* The switch sits beside the subtitle in the header: no extra row, and the file's name is what the two labels say. */
  .os-doc-switch { flex: none; }
</style>
