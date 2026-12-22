<script lang="ts">
import { HOWLNESS_REPO } from '@howlness/protocol';
import { Button, Dialog, EmptyState, IconButton, Loading } from '../ui';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import { releases } from '../releases.svelte';
import { store } from '../store.svelte';

/**
 * The release notes of the version the app shows, in a modal over the page. Mounted only while open, so focus goes
 * into the dialog and back to the version link on close; Escape, the backdrop and the close button dismiss it.
 */
const version = $derived(releases.release?.version ?? releases.latest?.version ?? (store.app?.devBuild ? '' : releases.version));
const releasesUrl = `https://github.com/${HOWLNESS_REPO}/releases`;
</script>

<Dialog title={`Release notes${version ? ` · v${version}` : ''}`} label={version ? `Release notes for v${version}` : 'Release notes'} icon="file-text" width={620} bodyClass="rn-body" onclose={() => releases.close()}>
  {#snippet head()}
    {#if releases.release}<IconButton quiet action="open-github" label="Open this release on GitHub" href={releases.release.url} target="_blank" rel="noreferrer" />{/if}
  {/snippet}
      {#if releases.loading}
        <Loading what="the release notes" />
      {:else if releases.error}
        <p class="rn-error" role="alert"><Icon name="triangle-alert" size={13} /> <span>{releases.error}</span></p>
        <div class="rn-actions">
          <Button size="sm" onclick={() => void releases.openNotes()}>Try again</Button>
          <Button size="sm" action="open-github" href={releasesUrl} target="_blank" rel="noreferrer">Releases on GitHub</Button>
        </div>
      {:else if releases.release}
        {#if releases.release.notes.trim()}
          <Markdown text={releases.release.notes} github proseClass="rn-markdown" />
        {:else}
          <EmptyState line>This release has no notes.</EmptyState>
        {/if}
      {/if}
</Dialog>

<style>
  .rn-error { display: flex; align-items: flex-start; gap: 6px; margin: 0; color: var(--error-text); font-size: var(--type-hint); line-height: 1.45; overflow-wrap: anywhere; }
  .rn-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  :global(.rn-body .rn-markdown > :first-child) { margin-top: 0; }
  :global(.rn-body .rn-markdown > :last-child) { margin-bottom: 0; }
</style>
