<script lang="ts">
import Icon from '../components/Icon.svelte';
import Markdown from '../components/Markdown.svelte';
import Spinner from '../components/Spinner.svelte';

/** A read-only document over the Sessions tab: a code review, the env runbook or a service log. */
let { title, subtitle = null, text, markdown = true, loading = false, error = null, onClose }: {
  title: string;
  subtitle?: string | null;
  text: string;
  markdown?: boolean;
  loading?: boolean;
  error?: string | null;
  onClose: () => void;
} = $props();
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') onClose(); }} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
  <div class="hl-modal os-dialog os-artifact-overlay" role="dialog" aria-modal="true" aria-label={title}>
    <header class="hl-modal-head">
      <Icon name="file-text" size={14} />
      <h2>{title}{#if subtitle} <span class="os-id">{subtitle}</span>{/if}</h2>
      <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Close" onclick={onClose}><Icon name="x" size={13} /></button>
    </header>
    <div class="hl-modal-body">
      {#if loading}
        <p class="ws-faint small"><Spinner size={11} /> Reading…</p>
      {:else if error}
        <div class="os-banner err" role="alert">{error}</div>
      {:else if markdown}
        <Markdown {text} />
      {:else}
        <pre class="os-log-text">{text}</pre>
      {/if}
    </div>
  </div>
</div>
