<script lang="ts">
import Button from '../ui/Button.svelte';
import type { ChangePrCommentsEntry, PullRequest } from '@howlness/protocol';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import type { ChangePrs } from './codeState.svelte';
import { prAttention } from './repoGroups';
import PrCommentsModal from './PrCommentsModal.svelte';

/**
 * One repo's pull request in a single line, only when it asks for something:
 * open review comments (click to peek, Triage starts the read-only session),
 * failing checks, a change request. Replies, resolving and the full list stay
 * in the Source control tab.
 */
let { pr, entry, prs, label }: { pr: PullRequest | null; entry: ChangePrCommentsEntry | null; prs: ChangePrs; label: string } = $props();

let showAll = $state(false);

const attention = $derived(prAttention(pr, entry));
const allItems = $derived(entry?.comments?.items ?? []);
</script>

{#if attention}
  <div class="os-pr-line" role="group" aria-label={`Pull request of ${label}`}>
    {#if attention.open > 0}
      <button type="button" class="os-pr-count" title="Show all the comments of this pull request" onclick={() => (showAll = true)}>
        <Icon name="message-square" size={10} />{attention.open} open
      </button>
    {/if}
    {#if attention.unresolved > attention.open}
      <button type="button" class="os-pr-count os-pr-flag warn" title="Review threads not resolved on GitHub yet, including the ones already answered. Click to read them" onclick={() => (showAll = true)}>
        <Icon name="message-square" size={10} />{attention.unresolved} unresolved
      </button>
    {/if}
    {#if attention.failing > 0}
      <span class="os-pr-flag err" title="Checks failing on the pull request (details in the Source control tab or on GitHub)">
        <Icon name="circle-x" size={10} />{attention.failing} failing
      </span>
    {/if}
    {#if attention.changesRequested}
      <span class="os-pr-flag warn" title="A reviewer requested changes">changes requested</span>
    {/if}
    <span class="grow"></span>
    {#if entry && attention.open > 0}
      <Button size="sm" disabled={!!prs.busy} aria-label={`Triage the comments of ${label}`} title="Start a read-only session that triages the open comments with the pr-comment-triage skill" onclick={() => void prs.triage(entry)}>
        {#if prs.busy === entry.name}<Spinner size={10} />{/if}Triage
      </Button>
    {/if}
  </div>
  {#if showAll}<PrCommentsModal {label} items={allItems} loadCode={entry ? (file, from, to) => prs.code(entry.name, file, from, to) : null} onClose={() => (showAll = false)} />{/if}
{/if}
