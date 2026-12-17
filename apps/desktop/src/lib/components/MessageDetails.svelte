<script lang="ts">
/**
 * "What this reply ran with, and what it cost": the settings the engine had in force when it sent that one request,
 * and what the backend reported for it. Every value comes from what the engine recorded on the item; a figure the
 * engine or the backend never reported says so instead of showing a guess.
 */
import { detailRows, type ReplyItem } from '../messageDetails';

let { item, from = 'top' }: { item: ReplyItem; from?: 'top' | 'bottom' } = $props();

const rows = $derived(detailRows(item));
/** The side of the message the panel hangs off: under the top row, or above the bottom one, so it is beside the
 *  button that was pressed even when the reply is taller than the thread. */
let flipped = $state(false);
const side = $derived<'top' | 'bottom'>(flipped ? (from === 'top' ? 'bottom' : 'top') : from);

/**
 * The panel must stay inside the thread. If the side it opens on has no room (a very short thread), it takes the
 * other one once — never flipping back, so a measurement cannot bounce between the two.
 */
function fitDetails(node: HTMLElement) {
  const scroller = node.closest('.ws-messages') as HTMLElement | null;
  const box = scroller?.getBoundingClientRect();
  if (!box) return;
  const inside = (rect: DOMRect) => rect.top >= box.top + 4 && rect.bottom <= box.bottom - 4;
  if (inside(node.getBoundingClientRect())) return;
  // See what the other side would look like before agreeing to move there.
  const other = from === 'top' ? 'bottom' : 'top';
  node.classList.toggle('from-bottom', other === 'bottom');
  if (inside(node.getBoundingClientRect())) flipped = true;
  else node.classList.toggle('from-bottom', from === 'bottom');
}
</script>

<div class="hl-msg-details" class:from-bottom={side === 'bottom'} role="group"
  aria-label="What this reply ran with, and what it cost" use:fitDetails>
  <dl>
    {#each rows as row (row.label)}
      <div class="hl-msg-details-row">
        <dt>{row.label}</dt>
        <dd>{row.value}</dd>
      </div>
    {/each}
  </dl>
</div>

<style>
  .hl-msg-details {
    position: absolute; top: 22px; right: 0; z-index: 5;
    min-width: 230px; max-width: min(320px, calc(100vw - 32px));
    background: var(--surface-panel); border: 1px solid var(--border-strong); box-shadow: var(--shadow-pop);
  }
  /* Opened from the bottom action row: sit above the message's bottom edge, beside that row. */
  .hl-msg-details.from-bottom { top: auto; bottom: 22px; }
  .hl-msg-details dl { margin: 0; padding: 6px 0; }
  .hl-msg-details-row { display: grid; grid-template-columns: 78px minmax(0, 1fr); gap: 8px; padding: 2px 10px; }
  .hl-msg-details-row dt { font: 10px var(--mono); text-transform: uppercase; letter-spacing: .06em; color: var(--faint); align-self: center; }
  .hl-msg-details-row dd { margin: 0; font: 11.5px var(--mono); color: var(--text); overflow-wrap: anywhere; }
  /* The figures that sum up the request (cost, tokens, took) close the panel, after the settings they came from. */
  .hl-msg-details-row:nth-last-child(-n + 3) { border-top: 1px solid var(--border); padding-top: 4px; margin-top: 2px; }
</style>
