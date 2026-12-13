<script lang="ts">
/**
 * One inline reference drawn as a chip: the type icon and a label, a warning look when the target is gone, and a hover
 * card with the details (full path, size, title, status, a thumbnail for pictures). The composer puts it inside the
 * prompt text; the thread draws the same chip for what the user sent. Clicking opens the target where that makes sense.
 */
import type { PromptRef } from '@howlness/protocol';
import { refFallbackLabel } from '@howlness/protocol';
import { api } from '../api';
import { iconOf } from '../refIcons';
import { refInfo, type RefScope } from '../refInfo.svelte';
import { openInternal } from '../openInternal';
import Icon from './Icon.svelte';
import ImagePreview from './ImagePreview.svelte';

let { ref, scope, onopen }: { ref: PromptRef; scope: RefScope; onopen?: () => void } = $props();

const info = $derived(refInfo.info(scope, ref));
const label = $derived(info?.label ?? refFallbackLabel(ref));
const broken = $derived(info ? !info.ok : false);
const attachment = $derived(ref.kind === 'att' ? scope.attachments.find((item) => String(item.number) === ref.id) ?? null : null);
const icon = $derived(iconOf(ref, info?.attachment?.kind ?? attachment?.kind));
const clickable = $derived(!broken && (['file', 'session', 'artifact', 'change'].includes(ref.kind) || attachment?.kind === 'image'));

let el = $state<HTMLElement | undefined>();
let card = $state<{ left: number; top: number } | null>(null);
let preview = $state(false);
let timer: ReturnType<typeof setTimeout> | undefined;

function enter() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!el) return;
    const box = el.getBoundingClientRect();
    card = { left: Math.max(8, Math.min(box.left, window.innerWidth - 340)), top: box.top > 160 ? box.top - 6 : box.bottom + 6 };
  }, 250);
}

function leave() {
  clearTimeout(timer);
  card = null;
}

// A card that is open closes when the reader types or scrolls: it only answers a hover.
$effect(() => {
  if (!card) return;
  window.addEventListener('keydown', leave, true);
  window.addEventListener('scroll', leave, true);
  return () => {
    window.removeEventListener('keydown', leave, true);
    window.removeEventListener('scroll', leave, true);
  };
});

function open(event: MouseEvent) {
  if (!clickable) return;
  event.preventDefault();
  event.stopPropagation();
  onopen?.();
  if (attachment?.kind === 'image') preview = true;
  else if (ref.kind === 'file') openInternal({ kind: 'file', path: ref.id, from: null, to: null });
  else if (ref.kind === 'session') openInternal({ kind: 'session', id: ref.id });
  else if (ref.kind === 'artifact') openInternal({ kind: 'artifact', id: ref.id });
  else if (ref.kind === 'change') openInternal({ kind: 'change', id: ref.id });
}
</script>

<span bind:this={el} class="hl-pref" class:is-broken={broken} class:is-open={clickable} data-ref-kind={ref.kind}
  role="presentation" onmouseenter={enter} onmouseleave={leave} onmousedown={leave} onclick={open}>
  <Icon name={broken ? 'triangle-alert' : icon} size={12} />
  <span class="hl-pref-label">{label}</span>
</span>

{#if card}
  <div class="hl-pref-card" role="tooltip" style={`left:${card.left}px;top:${card.top}px;${card.top < (el?.getBoundingClientRect().top ?? 0) ? 'transform:translateY(-100%)' : ''}`}>
    {#if ref.kind === 'att' && attachment?.kind === 'image'}
      <img class="hl-pref-thumb" src={api.attachmentUrl(attachment.id)} alt={attachment.name} />
    {/if}
    <div class="hl-pref-title"><Icon name={broken ? 'triangle-alert' : icon} size={12} /> {label}</div>
    {#if info?.detail}<div class="hl-pref-detail">{info.detail}</div>{/if}
    {#if broken}<div class="hl-pref-problem">Broken: {info?.problem ?? 'it no longer resolves'}.</div>{/if}
    {#if !info}<div class="hl-pref-detail">{ref.kind}: {ref.id}</div>{/if}
  </div>
{/if}

{#if attachment && preview}
  <ImagePreview file={attachment} onClose={() => (preview = false)} />
{/if}

<style>
  .hl-pref {
    display: inline-flex; align-items: center; gap: 4px; vertical-align: baseline;
    max-width: 34ch; padding: 0 6px; margin: 0 1px;
    border: 1px solid color-mix(in srgb, var(--primary) 40%, var(--border-strong));
    background: color-mix(in srgb, var(--primary) 10%, transparent);
    color: var(--text); font: 12px/1.45 var(--mono); border-radius: 4px;
    white-space: nowrap; user-select: all; cursor: default;
  }
  .hl-pref.is-open { cursor: pointer; }
  .hl-pref.is-open:hover { background: color-mix(in srgb, var(--primary) 20%, transparent); }
  .hl-pref :global(svg) { flex: none; color: var(--primary); }
  .hl-pref-label { overflow: hidden; text-overflow: ellipsis; }
  .hl-pref.is-broken { border-color: var(--warn, #d9a441); background: color-mix(in srgb, var(--warn, #d9a441) 12%, transparent); }
  .hl-pref.is-broken :global(svg) { color: var(--warn, #d9a441); }
  .hl-pref.is-broken .hl-pref-label { text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--warn, #d9a441) 70%, transparent); }
  .hl-pref-card {
    position: fixed; z-index: 90; width: 320px; max-width: calc(100vw - 16px); padding: 8px 10px;
    background: var(--panel, #1c1814); border: 1px solid var(--border-strong); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    font: 12px/1.45 var(--chat); color: var(--text); pointer-events: none;
  }
  .hl-pref-title { display: flex; gap: 6px; align-items: center; font-weight: 600; word-break: break-all; }
  .hl-pref-detail { color: var(--muted); margin-top: 3px; word-break: break-all; }
  .hl-pref-problem { color: var(--warn, #d9a441); margin-top: 3px; }
  .hl-pref-thumb { display: block; max-width: 100%; max-height: 150px; margin-bottom: 6px; border: 1px solid var(--border); }
</style>
