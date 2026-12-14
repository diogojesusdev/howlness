<script lang="ts">
import Button from '../ui/Button.svelte';
import type { ChangePrCommentsEntry, PullRequest } from '@howlness/protocol';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import type { ChangePrs } from './codeState.svelte';
import { prAttention } from './repoGroups';
import { userLabel } from '../sourceControl';

/**
 * One repo's pull request in a single line, only when it asks for something:
 * open review comments (click to peek, Triage starts the read-only session),
 * failing checks, a change request. Replies, resolving and the full list stay
 * in the Source control tab.
 */
let { pr, entry, prs, label }: { pr: PullRequest | null; entry: ChangePrCommentsEntry | null; prs: ChangePrs; label: string } = $props();

let expanded = $state(false);

const attention = $derived(prAttention(pr, entry));
const items = $derived(entry?.comments?.items.filter((item) => !item.handledBy) ?? []);
const where = (item: { path: string | null; line: number | null; kind: string }) => (item.kind === 'thread' ? `${item.path ?? '?'}${item.line ? `:${item.line}` : ''}` : 'conversation');
</script>

{#if attention}
  <div class="os-pr-line" role="group" aria-label={`Pull request of ${label}`}>
    {#if attention.open > 0}
      <button type="button" class="os-pr-count" aria-expanded={expanded} title="Show the comments not handled on GitHub yet" onclick={() => (expanded = !expanded)}>
        <Icon name="message-square" size={10} />{attention.open} open
      </button>
    {/if}
    {#if attention.unresolved > attention.open}
      <span class="os-pr-flag warn" title="Review threads not resolved on GitHub yet, including the ones already answered">
        <Icon name="message-square" size={10} />{attention.unresolved} unresolved
      </span>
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
  {#if expanded && items.length}
    <ul class="os-prc-list">
      {#each items as item (item.id)}
        <li class="os-prc-item">
          <span class="os-prc-where">{where(item)}{item.outdated ? ' · outdated' : ''} · {userLabel(item.author, item.authorName)}</span>
          <span class="os-prc-body">{item.body.length > 160 ? `${item.body.slice(0, 160)}…` : item.body}</span>
        </li>
      {/each}
    </ul>
  {/if}
{/if}
