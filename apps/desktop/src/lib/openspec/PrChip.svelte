<script lang="ts">
import type { PullRequest } from '@howlness/protocol';
import { openExternal } from '../shell';
import Icon from '../components/Icon.svelte';

/** A pull request as a small chip that opens it on GitHub: number, state, and the checks when they fail. */
let { pr, label = '' }: { pr: PullRequest; label?: string } = $props();

const state = $derived(pr.draft ? 'draft' : pr.state.toLowerCase());
const tone = $derived(state === 'merged' ? 'ok' : state === 'closed' ? 'warn' : pr.checks?.failing ? 'err' : 'info');
const title = $derived(`${label ? `${label}: ` : ''}#${pr.number} ${pr.title} (${state}${pr.checks?.failing ? `, ${pr.checks.failing} failing check${pr.checks.failing === 1 ? '' : 's'}` : ''}). Open on GitHub`);
</script>

<button type="button" class={`hl-chip os-pr-chip ${tone}`} {title} aria-label={`Pull request #${pr.number}, ${state}`} onclick={() => void openExternal(pr.url)}>
  <Icon name="git-pull-request" size={11} />#{pr.number}{#if state !== 'open'}<span class="os-pr-state">{state}</span>{/if}
</button>

<style>
  .os-pr-chip { cursor: pointer; background: transparent; }
  .os-pr-chip:hover { border-color: var(--primary); }
  .os-pr-state { opacity: .8; }
</style>
