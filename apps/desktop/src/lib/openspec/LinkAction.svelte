<script lang="ts">
import type { FeatureLinkReview, LocalEnvLink } from '@howlness/protocol';
import Button from '../ui/Button.svelte';
import Popover from '../ui/Popover.svelte';
import Spinner from '../components/Spinner.svelte';
import type { ChangeEnv } from './codeState.svelte';

/**
 * The one action of a link row, whether the link is a file this machine writes (Local Env) or a ConfigMap a cluster
 * holds (K8S Env): the same quiet button, the same word for its state, the same tooltip telling what pressing it does.
 * A cluster link keeps one difference, because it is a security gate: before it may switch anything, the exact target
 * (context, namespace, ConfigMap, key, deployment) has to be reviewed and approved once. Until then the button asks for
 * that review instead of linking, and says which Kubernetes context.
 */
let { env, link, working }: { env: ChangeEnv; link: LocalEnvLink; working: boolean } = $props();

let open = $state(false);
let pending = $state(false);
let contexts = $state<string[]>([]);
let checking = $state('');
let review = $state<FeatureLinkReview | null>(null);
let error = $state('');

const blocked = $derived(link.cluster?.blocked ?? null);
const approval = $derived(link.cluster?.approval ?? null);
/** A cluster link nobody reviewed yet: its state is unknown until the cluster is read. */
const unreviewed = $derived(!!link.cluster && !approval);
const undo = $derived(link.status === 'linked');
const disabled = $derived(!!env.busy || working);
const rowBusy = $derived(env.busy === `cluster:${link.id}`);
const word = $derived(undo ? 'Linked' : 'Link');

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

/** The file link's own toggle, and the cluster link's once its target is approved. */
function act(): void {
  if (link.cluster) void env.actCluster([link], undo ? 'unlink' : 'link');
  else env.toggle(link);
}
</script>

{#if blocked}
  <Button size="sm" quiet icon="shield-alert" class="os-env-linkbtn" disabled title={blocked} aria-label={`${link.from} to ${link.to}: ${blocked}`}>{word}</Button>
{:else if unreviewed}
  <!-- The gate: nothing switches a cluster setting before the user has seen exactly which one. -->
  <Popover label="Review cluster target" align="end" bind:open>
    {#snippet trigger({ open: expanded, toggle })}
      <Button size="sm" quiet icon="shield-check" class={`os-env-linkbtn${undo ? ' on' : ''}`} {disabled} aria-expanded={expanded}
        aria-label={`Review the cluster target before ${undo ? 'unlinking' : 'linking'} ${link.from} to ${link.to}`}
        title={`Cluster setting ${link.namespace}/${link.configmap} key ${link.key}: review the exact target once, and this row links and unlinks it like a file link.`}
        onclick={() => begin(toggle)}>{word}</Button>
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
{:else if approval && link.status === 'unknown'}
  <!-- Approved, but the cluster has not said what the setting holds now: read it before switching. -->
  <Button size="sm" quiet icon="rotate-cw" class="os-env-linkbtn" {disabled} busy={rowBusy} aria-label={`Read ${link.from} to ${link.to} in the cluster`}
    title="The cluster has not said what this setting holds now: read it, then Link or Unlink." onclick={() => void env.actCluster([link], 'read')}>Read</Button>
<!-- A cluster link is never `canToggle`: the engine sets that for the files it writes, and this one is a setting the
     approved target holds. Approved and read, it switches like a file link's -- the state it shows is the one read. -->
{:else if (link.canToggle || !!link.cluster) && (link.status !== 'linked' || link.canUnlink)}
  <Button size="sm" quiet icon="link-2" class={`os-env-linkbtn ${undo ? 'on' : ''}`} {disabled} busy={link.cluster ? rowBusy : env.busy === `link:${link.id}`}
    aria-label={`${undo ? 'Unlink' : 'Link'} ${link.from} ${undo ? 'from' : 'to'} ${link.to}`}
    title={undo
      ? `Linked: press to unlink (sets ${link.key} back to ${link.unlinkValue})${link.cluster ? ' and restarts the approved deployment' : ''}`
      : `Not linked: press to link (sets ${link.key} to ${link.value})${link.cluster ? ' and restarts the approved deployment' : ''}`}
    onclick={act}>{word}</Button>
{:else if (link.canToggle || !!link.cluster) && undo}
  <!-- Linked, but there is no value to go back to: the button stays, disabled, and says why. -->
  <Button size="sm" quiet icon="link-2" class="os-env-linkbtn on" disabled aria-label={`${link.from} is linked to ${link.to}`}
    title={`Linked, and it cannot be unlinked: ${link.cluster ? 'the reviewed target is gone' : 'env.json has no unlinkValue for ' + link.key}, so there is no value to put back.`}>{word}</Button>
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
