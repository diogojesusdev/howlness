<script lang="ts">
/**
 * At most one quiet line above the message box about a cost the user can do something about now: its button does it, the
 * cross puts it away for good. The engine decides when there is one; it is asked when the session opens, after a turn, and
 * when the user comes back to the message box.
 */
import type { CostHint } from '@howlness/protocol';
import { untrack } from 'svelte';
import { costs } from '../../costs/costs.svelte';
import { HINT_BUTTON, takeHint } from '../../costs/hints';
import { store } from '../../store.svelte';
import Button from '../../ui/Button.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Icon from '../Icon.svelte';

let { sessionId, running, oncompact }: { sessionId: string; running: boolean; oncompact?: () => void } = $props();

const PAUSE = 5 * 60_000;
let hint = $state<CostHint | null>(null);
let asked = 0;

function ask(): void {
  const id = sessionId;
  asked = Date.now();
  void costs.hint(id).then((next) => { if (id === sessionId) hint = next; }, () => undefined);
}

$effect(() => {
  void sessionId;
  if (running) {
    hint = null;
    return;
  }
  // The turn's last call is filed just after the turn ends.
  const timer = setTimeout(() => untrack(ask), 900);
  return () => clearTimeout(timer);
});

function back(event: FocusEvent): void {
  if (running || Date.now() - asked < PAUSE) return;
  if ((event.target as Element | null)?.closest?.('.ws-composer')) ask();
}

function away(): void {
  hint = null;
  void costs.dismissHint(sessionId).catch(() => undefined);
}

async function take(): Promise<void> {
  const now = hint;
  if (!now) return;
  away();
  await takeHint(now, sessionId);
}
</script>

<svelte:window onfocusin={back} />

{#if hint}
  <div class="cost-hint" role="status">
    <Icon name="hint" size={14} /><span class="words">{hint.text}</span>
    <Button size="sm" onclick={take}>{HINT_BUTTON[hint.kind]}</Button>
    {#if hint.kind === 'carry-over' && oncompact}<Button size="sm" quiet onclick={() => { away(); oncompact(); }}>Compact</Button>{/if}
    {#if hint.kind === 'lower-context'}<Button size="sm" quiet onclick={() => store.toggleCostPanel(sessionId)}>See why</Button>{/if}
    <IconButton bare action="close" label="Close this hint" onclick={away} />
  </div>
{/if}

<style>
  .cost-hint { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-bottom: 8px; padding: 6px 10px; background: var(--fill); color: var(--text); font-size: var(--type-control); }
  .words { flex: 1 1 260px; min-width: 0; }
</style>
