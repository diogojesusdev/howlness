<script lang="ts">
import Button from '../ui/Button.svelte';
import type { AddressedStatus, ChangePrCommentsEntry, PrCommentItem, PullRequest } from '@howlness/protocol';
import Icon from '../components/Icon.svelte';
import FailingChecks from '../components/FailingChecks.svelte';
import type { ChangePrs } from './codeState.svelte';
import { prAttention } from './repoGroups';
import PrCommentsModal from './PrCommentsModal.svelte';

/**
 * One repo's pull request in a single line, only when it asks for something:
 * conflicts with its base, open review comments (Triage opens a picker of the
 * comments to send to the read-only triage session; the count opens the same
 * picker on a code repo, and the read-only list on the specs store), failing
 * checks, a change request. Replies, resolving and the full list stay in the
 * Source control tab.
 *
 * countTriages: a code repo's N open opens the same triage dialog as Triage.
 */
let { pr, entry, prs, label, countTriages = false }: { pr: PullRequest | null; entry: ChangePrCommentsEntry | null; prs: ChangePrs; label: string; countTriages?: boolean } = $props();

let showAll = $state(false);
let showTriage = $state(false);

const attention = $derived(prAttention(pr, entry));
// Like the Triage button, the triage dialog is not offered while another pull request's triage is starting.
const countOpensTriage = $derived(countTriages && !!entry && !prs.busy);
const allItems = $derived(entry?.comments?.items ?? []);
const code = $derived(entry ? (file: string, from: number, to: number) => prs.code(entry.name, file, from, to) : null);
const mark = (item: PrCommentItem, status: AddressedStatus | null) => (entry ? prs.markAddressed(entry, item, status) : Promise.resolve(false));
</script>

{#if attention}
  <div class="os-pr-line" role="group" aria-label={`Pull request of ${label}`}>
    {#if attention.conflicting}
      <span class="os-pr-flag err" data-tip="Merging this pull request conflicts with its base branch: resolve the conflicts first (the checkout is in the Source control tab)">
        <Icon name="triangle-alert" size={10} />conflicts
      </span>
    {/if}
    {#if attention.open > 0}
      <button type="button" class="os-pr-count" title={countOpensTriage ? 'Pick the comments of this pull request a read-only session should triage' : 'Show all the comments of this pull request'} onclick={() => { if (countOpensTriage) showTriage = true; else showAll = true; }}>
        <Icon name="message-square" size={10} />{attention.open} open
      </button>
    {/if}
    {#if attention.unresolved > attention.open}
      <button type="button" class="os-pr-count os-pr-flag warn" title="Review threads not resolved on GitHub yet, including the ones already answered. Click to read them" onclick={() => (showAll = true)}>
        <Icon name="message-square" size={10} />{attention.unresolved} unresolved
      </button>
    {/if}
    {#if attention.failing > 0}
      <FailingChecks class="os-pr-flag err" scopeId={prs.scopeId || null} prUrl={pr?.url} count={attention.failing} />
    {/if}
    {#if attention.changesRequested}
      <span class="os-pr-flag warn" title="A reviewer requested changes">changes requested</span>
    {/if}
    <span class="grow"></span>
    {#if entry && (attention.open > 0 || attention.unresolved > 0)}
      <Button size="sm" disabled={!!prs.busy} aria-label={`Triage the comments of ${label}`} title="Pick the open and unresolved comments a read-only session should triage with the pr-comment-triage skill" onclick={() => (showTriage = true)}>
        Triage
      </Button>
    {/if}
  </div>
  {#if showAll}<PrCommentsModal {label} items={allItems} loadCode={code} onMark={mark} onClose={() => (showAll = false)} />{/if}
  {#if showTriage && entry}
    <PrCommentsModal {label} items={allItems} loadCode={code} onMark={mark} triage={{ busy: prs.busy === entry.name, onRun: (ids) => void prs.triage(entry, ids).then((started) => { if (started) showTriage = false; }) }} onClose={() => (showTriage = false)} />
  {/if}
{/if}
