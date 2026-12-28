<script lang="ts">
/**
 * "Review all with AI" on a Jira band (ADR-0065): the AI reviews every open pull request of the issue that has no fresh
 * review, then compares them against the issue's acceptance criteria. The button opens the choice of depth and starts it;
 * nothing is ever posted to GitHub from here.
 */
import type { Review, ReviewConfiguration } from '@howlness/protocol';
import { desk } from '../../review/desk.svelte';
import { store } from '../../store.svelte';
import Button from '../../ui/Button.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Popover from '../../ui/Popover.svelte';

let { key, reviews }: { key: string; reviews: Review[] } = $props();

let open = $state(false);
let depth = $state<'single' | 'complex'>('single');

const group = $derived(desk.groupFor(key));
const running = $derived(!!group && ['reviewing', 'synthesizing'].includes(group.state));
/** What the last review of this issue ran with on this backend, so the group uses the same agent and model. */
const configuration = $derived.by((): ReviewConfiguration => {
  for (const review of reviews) for (const run of review.runs) if (run.configuration && run.configuration.backend === store.backend) return { ...run.configuration, roles: undefined };
  return { backend: store.backend };
});

async function start(): Promise<void> {
  const ok = await desk.reviewAll(key, configuration, { kind: depth });
  if (ok) open = false;
}
</script>

<Popover bind:open align="end" label={`Review all pull requests of ${key} with AI`} class="rv-pop">
  {#snippet trigger({ open: shown, toggle })}
    <IconButton quiet size="sm" action="review-all" label="Review all with AI" expanded={shown} busy={running || !!desk.busy[`group:${key}`]} onclick={toggle} />
  {/snippet}
  <form class="rv-form" onsubmit={(event) => { event.preventDefault(); void start(); }}>
    <p class="rv-note">The AI reviews the open pull requests of {key} that have no review of their latest commit, three at a time. Then it reads the Jira acceptance criteria and says which pull request covers each one.</p>
    <div class="rv-choices" role="radiogroup" aria-label="How thorough">
      <label class:on={depth === 'single'}><input type="radio" name="rv-all-depth" value="single" checked={depth === 'single'} onchange={() => (depth = 'single')} /><strong>Standard</strong><span>One reviewer per pull request.</span></label>
      <label class:on={depth === 'complex'}><input type="radio" name="rv-all-depth" value="complex" checked={depth === 'complex'} onchange={() => (depth = 'complex')} /><strong>Deep</strong><span>Two reviewers and a judge per pull request. Slower and costs more.</span></label>
    </div>
    <div class="rv-form-foot">
      <span class="rv-quiet">{running ? 'Already running.' : 'It never writes to GitHub.'}</span>
      {#if running}<Button variant="primary" type="button" onclick={() => { desk.showGroup(key); open = false; }}>Show</Button>
      {:else}<Button variant="primary" type="submit" busy={!!desk.busy[`group:${key}`]}>Start</Button>{/if}
    </div>
  </form>
</Popover>
