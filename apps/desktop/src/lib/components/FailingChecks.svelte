<script lang="ts">
/**
 * "N failing" on a pull request, with a popover of the failing checks on hover or keyboard focus (a click toggles it
 * too). Each row opens that check's page on GitHub. Without a scope or a readable PR address it stays a plain flag.
 */
import { prTargetFromUrl } from '../prChecks';
import Popover from '../ui/Popover.svelte';
import FailingCheckList from './FailingCheckList.svelte';
import Icon from './Icon.svelte';

let { scopeId, prUrl, count, class: extra = '' }: { scopeId: string | null; prUrl: string | null | undefined; count: number; class?: string } = $props();

const target = $derived(prTargetFromUrl(prUrl));
let open = $state(false);
let timer: ReturnType<typeof setTimeout> | undefined;
/** Escape closes the panel and returns focus to the trigger; that focus must not open it again. */
let dismissed = false;

/** Hover opens after a short pause and closes after a short grace, so the pointer can cross into the panel. */
function later(next: boolean, ms: number) {
  clearTimeout(timer);
  timer = setTimeout(() => (open = next), ms);
}
const stay = () => clearTimeout(timer);

function focused() {
  if (dismissed) { dismissed = false; return; }
  later(true, 0);
}

function intoPanel(event: KeyboardEvent) {
  if (!open || (event.key !== 'ArrowDown' && event.key !== 'Enter')) return;
  const first = document.querySelector<HTMLElement>('.hl-fail-pop .ws-menu-item:not(:disabled)');
  if (event.key === 'ArrowDown' || first) { event.preventDefault(); first?.focus(); }
}

function leaveFocus(event: FocusEvent) {
  const next = event.relatedTarget;
  if (next instanceof Element && next.closest('.hl-fail-pop, .hl-fail-trigger')) return;
  later(false, 0);
}

function rowKeys(event: KeyboardEvent) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const rows = [...document.querySelectorAll<HTMLElement>('.hl-fail-pop .ws-menu-item:not(:disabled)')];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  rows[(at + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus();
  event.preventDefault();
}
</script>

<svelte:window onkeydowncapture={(event) => {
  if (event.key === 'Escape' && open) {
    clearTimeout(timer);
    dismissed = true;
    setTimeout(() => (dismissed = false), 0);
  }
}} />

{#if target && scopeId}
  <Popover bind:open prefer="down" label={`Failing checks of #${target.number}`} class="hl-fail-pop">
    {#snippet trigger()}
      <button type="button" class={`hl-fail-trigger ${extra}`.trim()} aria-haspopup="menu" aria-expanded={open}
        onclick={() => { stay(); open = true; }}
        onmouseenter={() => later(true, 150)} onmouseleave={() => later(false, 200)}
        onfocus={focused} onblur={leaveFocus} onkeydown={intoPanel}>
        <Icon name="circle-x" size={10} />{count} failing
      </button>
    {/snippet}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div onmouseenter={stay} onmouseleave={() => later(false, 200)} onfocusout={leaveFocus} onkeydown={rowKeys}>
      <FailingCheckList {scopeId} {target} label={`Failing checks of #${target.number}`} />
    </div>
  </Popover>
{:else}
  <span class={extra} data-tip="Checks failing on the pull request (details in the Source control tab or on GitHub)"><Icon name="circle-x" size={10} />{count} failing</span>
{/if}

<style>
  .hl-fail-trigger { padding: 0; border: 0; background: none; cursor: pointer; }
  .hl-fail-trigger:hover, .hl-fail-trigger[aria-expanded='true'] { text-decoration: underline; }
  :global(.ws-pop.hl-fail-pop) { padding: 4px 0; min-width: 220px; max-width: min(380px, calc(100vw - 16px)); }
</style>
