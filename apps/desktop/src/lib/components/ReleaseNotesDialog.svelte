<script lang="ts">
import { onMount } from 'svelte';
import { HOWLNESS_REPO } from '@howlness/protocol';
import { Button, IconButton } from '../ui';
import { modalFocus } from '../ui/modalFocus';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import Spinner from './Spinner.svelte';
import { releases } from '../releases.svelte';
import { store } from '../store.svelte';

/**
 * The release notes of the version the app shows, in a modal over the page. Mounted only while open, so focus goes
 * into the dialog and back to the version link on close; Escape, the backdrop and the close button dismiss it.
 */
let dialog = $state<HTMLElement | null>(null);
onMount(() => modalFocus(() => dialog));

const version = $derived(releases.release?.version ?? releases.latest?.version ?? (store.app?.devBuild ? '' : releases.version));
const releasesUrl = `https://github.com/${HOWLNESS_REPO}/releases`;
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') releases.close(); }} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) releases.close(); }}>
  <div class="hl-modal rn-dialog" role="dialog" aria-modal="true" aria-label={version ? `Release notes for v${version}` : 'Release notes'} tabindex="-1" bind:this={dialog}>
    <header class="hl-modal-head">
      <Icon name="sparkles" size={14} />
      <h2>Release notes{version ? ` · v${version}` : ''}</h2>
      {#if releases.release}
        <IconButton icon="external-link" label="Open this release on GitHub" href={releases.release.url} target="_blank" rel="noreferrer" />
      {/if}
      <IconButton icon="x" label="Close" onclick={() => releases.close()} />
    </header>
    <div class="hl-modal-body rn-body">
      {#if releases.loading}
        <p class="rn-status"><Spinner size={12} /> Loading release notes…</p>
      {:else if releases.error}
        <p class="rn-error" role="alert"><Icon name="triangle-alert" size={13} /> <span>{releases.error}</span></p>
        <div class="rn-actions">
          <Button size="sm" onclick={() => void releases.openNotes()}>Try again</Button>
          <Button size="sm" icon="external-link" href={releasesUrl} target="_blank" rel="noreferrer">Releases on GitHub</Button>
        </div>
      {:else if releases.release}
        {#if releases.release.notes.trim()}
          <Markdown text={releases.release.notes} github proseClass="rn-markdown" />
        {:else}
          <p class="rn-status">This release has no notes.</p>
        {/if}
      {/if}
    </div>
  </div>
</div>

<style>
  .rn-dialog { display: flex; flex-direction: column; min-height: 0; width: min(620px, 100%); overflow: hidden; }
  .rn-body { overflow-y: auto; min-height: 0; align-content: start; }
  .rn-status { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--muted); font-size: 0.75rem; }
  .rn-error { display: flex; align-items: flex-start; gap: 6px; margin: 0; color: var(--error-text); font-size: 0.75rem; line-height: 1.45; overflow-wrap: anywhere; }
  .rn-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .rn-body :global(.rn-markdown > :first-child) { margin-top: 0; }
  .rn-body :global(.rn-markdown > :last-child) { margin-bottom: 0; }
</style>
