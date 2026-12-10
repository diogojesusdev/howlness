<script lang="ts">
import Spinner from '../components/Spinner.svelte';
import ChangeLogView from './ChangeLogView.svelte';
import { ChangeWatch } from './openspec.svelte';
import { progressView } from './progress.svelte';

/**
 * The Retro tab of an OpenSpec folder, MAI Workstation's Retro: the
 * questions, decisions and corrections of the change the OpenSpec progress
 * column shows, each with Copy as Markdown.
 */
let { scopeId }: { scopeId: string } = $props();

const watch = new ChangeWatch();
const change = $derived(progressView.current?.scopeId === scopeId ? progressView.current.change.id : progressView.pick(scopeId));

$effect(() => {
  const id = change;
  if (!id) return;
  return watch.attach(scopeId, id);
});
</script>

<div class="os-tab-page">
  {#if !change}
    <p class="ws-faint small">Pick a change in the Sessions tab's OpenSpec progress first.</p>
  {:else if watch.error}
    <div class="os-banner err" role="alert">{watch.error}</div>
  {:else if !watch.detail || watch.detail.id !== change}
    <p class="ws-faint small"><Spinner size={11} /> Reading the change…</p>
  {:else}
    <h3 class="os-tab-title">Retro · {watch.detail.name}</h3>
    <p class="ws-faint small os-tab-note">The questions the change's sessions asked, the decisions they recorded and the corrections made after the first implementation, each with Copy as Markdown.</p>
    <ChangeLogView {scopeId} detail={watch.detail} empty="No questions, decisions or corrections recorded for this change yet." />
  {/if}
</div>
