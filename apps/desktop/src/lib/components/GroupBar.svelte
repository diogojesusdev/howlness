<script lang="ts">
import Chip from '../ui/Chip.svelte';
import Button from '../ui/Button.svelte';
import type { AssetOrigin, ResourceKind } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let {
  kind,
  origin,
  label,
  note = '',
  total,
  off,
  /** Howlness's own resources cannot be switched, so the bar shows no buttons. */
  locked = false,
  /** Ask before enabling the whole group (an MCP server runs a program). */
  confirmEnable = '',
  filtered = false,
  onSetAll,
}: {
  kind: ResourceKind;
  origin: AssetOrigin;
  label: string;
  note?: string;
  total: number;
  off: number;
  locked?: boolean;
  confirmEnable?: string;
  /** A filter is on: the bar counts what it keeps, and its buttons (which act on the whole group) are left out. */
  filtered?: boolean;
  /** Switch the group's own items instead of every resource of `origin` (a tab can mix origins). Returns how many changed. */
  onSetAll?: (disabled: boolean) => Promise<number | null>;
} = $props();

let busy = $state(false);

async function setAll(disabled: boolean): Promise<void> {
  if (!disabled && confirmEnable && !window.confirm(confirmEnable)) return;
  busy = true;
  try {
    const n = onSetAll ? await onSetAll(disabled) : (await store.toggleResources({ kind, all: true, origin, disabled }))?.changed.length ?? null;
    if (n !== null) {
      store.toast('info', n === 0 ? `Already ${disabled ? 'off' : 'on'}` : `${n} ${disabled ? 'switched off' : 'switched on'}`);
    }
  } finally {
    busy = false;
  }
}
</script>

<div class="group-bar">
  <span class="group-name">{label}</span>
  <Chip variant="count">{total}</Chip>
  {#if off > 0}<Chip tone="warn" title="Switched off, still listed">{off} off</Chip>{/if}
  {#if note}<span class="ws-faint small group-note" title={note}>{note}</span>{/if}
  {#if locked}
    <span class="ws-faint small group-lock"><Icon name="lock" size={11} /> always on</span>
  {:else if total > 0 && !filtered}
    <span class="group-actions">
      <Button size="sm" disabled={busy || off === 0} onclick={() => setAll(false)} title={`Switch every ${label} item on`}>
        {#if busy}<Spinner size={11} />{:else}<Icon name="check" size={11} />{/if} Enable all
      </Button>
      <Button size="sm" disabled={busy || off === total} onclick={() => setAll(true)} title={`Switch every ${label} item off`}>
        {#if busy}<Spinner size={11} />{:else}<Icon name="circle-slash" size={11} />{/if} Disable all
      </Button>
    </span>
  {/if}
</div>

<style>
  .group-bar { display: flex; gap: 6px; align-items: center; min-width: 0; }
  .group-name { font: 11px var(--mono); text-transform: uppercase; letter-spacing: .06em; color: var(--accent); white-space: nowrap; }
  .group-note { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .group-lock { margin-left: auto; display: inline-flex; gap: 4px; align-items: center; }
  .group-actions { margin-left: auto; display: inline-flex; gap: 6px; }
</style>
