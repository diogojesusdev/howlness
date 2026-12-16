<script lang="ts">
import type { FeatureLinkReview, LocalEnvLink } from '@howlness/protocol';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import Popover from '../ui/Popover.svelte';
import type { ChangeEnv } from './codeState.svelte';

let { env, link, working }: { env: ChangeEnv; link: LocalEnvLink; working: boolean } = $props();

let open = $state(false);
let pending = $state(false);
let contexts = $state<string[]>([]);
let checking = $state('');
let review = $state<FeatureLinkReview | null>(null);
let error = $state('');
const blocked = $derived(link.cluster?.blocked);
const disabled = $derived(!!env.busy || working);
const approval = $derived(link.cluster?.approval);
const undo = $derived(link.status === 'linked');
const rowBusy = $derived(env.busy === `cluster:${link.id}`);

async function run<T>(task: () => Promise<T>, apply: (value: T) => void) {
  pending = true;
  error = '';
  try {
    const value = await task();
    if (open) apply(value);
  } catch (failure) {
    if (open) error = failure instanceof Error ? failure.message : String(failure);
  } finally {
    pending = false;
  }
}

function begin(toggle: () => void) {
  toggle();
  if (!open || pending) return;
  contexts = [];
  review = null;
  void run(() => env.clusterContexts(link), (items) => { contexts = items; });
}
</script>

{#if blocked}
  <IconButton quiet icon="shield-alert" disabled label={blocked} />
{:else if approval}
  <IconButton quiet icon="rotate-cw" label={`Read ${link.from} to ${link.to} cluster setting`} disabled={disabled}
    onclick={() => void env.actCluster([link], 'read')} />
  <IconButton quiet icon={undo ? 'unlink-2' : 'link-2'} disabled={disabled || link.status === 'unknown'} busy={rowBusy}
    label={`${undo ? 'Unlink' : 'Link'} ${link.from} to ${link.to} in the cluster`}
    title={link.status === 'unknown' ? 'Read the cluster before switching this link' : `Set ${link.key} to ${undo ? link.unlinkValue : link.value} and restart the approved deployment`}
    onclick={() => void env.actCluster([link], undo ? 'unlink' : 'link')} />
{:else if link.cluster}
  <Popover label="Review cluster target" align="end" bind:open>
    {#snippet trigger({ open: expanded, toggle })}
      <IconButton quiet icon="shield-check" label={`Review target for ${link.from} to ${link.to}`} {disabled} {expanded}
        onclick={() => begin(toggle)} />
    {/snippet}
    <div class="target">
      <strong>Review cluster target</strong>
      {#if review}
        <p>Approval allows Link and Unlink to switch only this setting and restart this deployment.</p>
        <dl>
          <dt>Context</dt><dd>{review.target.context}</dd>
          <dt>API server</dt><dd>{review.apiServer}</dd>
          <dt>Namespace</dt><dd>{review.target.namespace}</dd>
          <dt>ConfigMap</dt><dd>{review.target.configmap}</dd>
          <dt>Key</dt><dd>{review.target.key}</dd>
          <dt>Deployment</dt><dd>{review.target.deployment}</dd>
          <dt>Link value</dt><dd>{review.target.value}</dd>
          <dt>Unlink value</dt><dd>{review.target.unlinkValue}</dd>
        </dl>
        <Button variant="primary" size="sm" busy={pending} disabled={pending || disabled}
          onclick={() => { const token = review?.confirmation; if (token) void run(() => env.approveCluster(link, token), () => { open = false; }); }}>
          Approve target
        </Button>
      {:else if contexts.length}
        <p>Choose the Kubernetes context to review.</p>
        <div class="contexts">
          {#each contexts as context (context)}
            <Button size="sm" disabled={pending || disabled} busy={pending && checking === context}
              onclick={() => { checking = context; void run(() => env.reviewCluster(link, context), (target) => { review = target; }); }}>
              <span class="context-name">{context}</span>
            </Button>
          {/each}
        </div>
      {:else if pending}
        <p role="status">Checking allowed contexts…</p>
      {:else if !error}
        <p>No matching context is allowed in kubectl settings.</p>
      {/if}
      {#if error}<p class="failure" role="alert">{error}</p>{/if}
    </div>
  </Popover>
{/if}

<style>
  .target { display: grid; gap: .55rem; width: min(25rem, 78vw); padding: .5rem; color: var(--text); white-space: normal; }
  .target p, .target dl, .target dd { margin: 0; }
  .target p, .target dt { color: var(--muted); }
  .target dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: .25rem .6rem; }
  .target dd { overflow-wrap: anywhere; }
  .contexts { display: grid; gap: .25rem; }
  .context-name { min-width: 0; white-space: normal; overflow-wrap: anywhere; text-align: left; }
  .target .failure { color: var(--err); }
</style>
