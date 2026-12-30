<script lang="ts">
/**
 * One inline reference drawn as a chip: the type icon (or the picture itself, for a picture attachment) and a label, a
 * warning look when the target is gone, and a hover card with the details (full path, size, title, status, a larger
 * thumbnail for pictures). The composer puts it inside the prompt text; the thread draws the same chip for what the
 * user sent. Clicking opens the target where that makes sense. An editable chip (one the editor passes `onremove` to)
 * shows a small × on hover that takes the reference out of the prompt; a sent one has none.
 */
import type { PromptRef } from '@howlness/protocol';
import { parseQuote, refFallbackLabel } from '@howlness/protocol';
import { iconOf } from '../refIcons';
import { refInfo, type RefScope } from '../refInfo.svelte';
import { openInternal } from '../openInternal';
import { awaitsApproval, stateMark } from '../orchestration';
import { chatStore } from '../store.svelte';
const store = chatStore();
import { railRepos } from '../openspec/railRepos.svelte';
import { sessionRefName } from '../openspec/sessionRef';
import SessionRefTag from '../openspec/SessionRefTag.svelte';
import Icon from './Icon.svelte';
import ImagePreview from './ImagePreview.svelte';
import StateMark from './StateMark.svelte';
import { GOTO_ITEM_EVENT } from '../quoteJump';

let { ref, scope, onopen, onremove }: { ref: PromptRef; scope: RefScope; onopen?: () => void; /** Editable chips only: what the × does (take the reference out of the prompt). */ onremove?: () => void } = $props();

const info = $derived(refInfo.info(scope, ref));
// A session chip follows the live session: its title and its status mark, as the session list shows them.
const live = $derived(ref.kind === 'session' ? store.session(ref.id) : null);
const mark = $derived(live ? stateMark(live) : '');
const MARK_TEXT: Record<string, string> = { needs: 'waiting for your answer', running: 'working', failed: 'failed', done: 'finished', '': 'not started' };
// An OpenSpec session reads as its stage tag and subject, as the rail says it; its change id is in the hover card.
const named = $derived(live ? sessionRefName(live, {
  from: store.changeOfSession(scope.sessionId ?? store.sessionId),
  names: live.openspec?.change ? railRepos.names(store.sessionIndex.changeHome(live) ?? live.scopeId, live.openspec.change) : null,
}) : null);
const tagged = $derived(!!named?.kind);
const label = $derived(live && named ? `${live.emoji ? `${live.emoji} ` : ''}${named.text}` : info?.label ?? refFallbackLabel(ref));
const shownName = $derived(named && tagged ? [named.name, named.other].filter(Boolean).join(' · ') : label);
const cardTitle = $derived(live && tagged ? live.title : label);
const broken = $derived(live ? false : info ? !info.ok : false);
const detail = $derived(live ? `${[store.scope(live.scopeId)?.label ?? 'session', live.openspec?.change].filter(Boolean).join(' · ')} · ${live.archivedAt ? 'archived' : mark === 'needs' && awaitsApproval(live) ? 'waiting for a tool permission' : MARK_TEXT[mark]}` : info?.detail);
const attachment = $derived(ref.kind === 'att' ? scope.attachments.find((item) => String(item.number) === ref.id) ?? null : null);
const icon = $derived(iconOf(ref, info?.attachment?.kind ?? attachment?.kind));
const quote = $derived(ref.kind === 'quote' ? parseQuote(ref.id) : null);
const clickable = $derived(!broken && (['file', 'session', 'artifact', 'change'].includes(ref.kind) || attachment?.kind === 'image' || !!quote));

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

/** A quote's card can be scrolled, so it stays while the pointer moves from the chip onto it. */
function leaveSoon() {
  if (!quote) return leave();
  clearTimeout(timer);
  timer = setTimeout(() => (card = null), 160);
}

function keepCard() {
  clearTimeout(timer);
}

// A card that is open closes when the reader types or scrolls: it only answers a hover.
$effect(() => {
  if (!card) return;
  const onScroll = (event: Event) => {
    // The card's own text scrolls without closing it.
    if (event.target instanceof Element && event.target.closest('.hl-pref-card')) return;
    leave();
  };
  window.addEventListener('keydown', leave, true);
  window.addEventListener('scroll', onScroll, true);
  return () => {
    window.removeEventListener('keydown', leave, true);
    window.removeEventListener('scroll', onScroll, true);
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
  else if (quote) {
    const excludeId = el?.closest<HTMLElement>('[data-find-id]')?.dataset.findId;
    window.dispatchEvent(new CustomEvent(GOTO_ITEM_EVENT, {
      detail: { ...(quote.source ? { id: quote.source } : {}), text: quote.text, ...(excludeId ? { excludeId } : {}) },
    }));
  }
}
</script>

<span bind:this={el} class="hl-pref" class:is-broken={broken} class:is-open={clickable} class:can-remove={!!onremove} data-ref-kind={ref.kind}
  role="presentation" onmouseenter={enter} onmouseleave={leaveSoon} onmousedown={leave} onclick={open}>
  {#if live && mark}
    <StateMark state={mark} seed={live.id} approval={awaitsApproval(live)} title={MARK_TEXT[mark]} />
  {:else if attachment?.kind === 'image'}
    <img class="hl-pref-pic" src={store.api.attachmentUrl(attachment.id)} alt="" draggable="false" loading="lazy" />
  {:else}
    <Icon name={broken ? 'triangle-alert' : icon} size={12} />
  {/if}
  {#if named && tagged}<SessionRefTag name={named} />{/if}
  {#if shownName}<span class="hl-pref-label">{shownName}</span>{/if}
  {#if onremove}
    <button type="button" class="hl-pref-x" aria-label={`Remove the reference to ${label}`}
      onmousedown={(event) => { event.preventDefault(); event.stopPropagation(); }}
      onclick={(event) => { event.preventDefault(); event.stopPropagation(); onremove(); }}>
      <Icon name="x" size={10} />
    </button>
  {/if}
</span>

{#if card}
  <div class="hl-pref-card" class:is-quote={!!quote} role="tooltip" onmouseenter={keepCard} onmouseleave={leave} style={`left:${card.left}px;top:${card.top}px;${card.top < (el?.getBoundingClientRect().top ?? 0) ? 'transform:translateY(-100%)' : ''}`}>
    {#if ref.kind === 'att' && attachment?.kind === 'image'}
      <img class="hl-pref-thumb" src={store.api.attachmentUrl(attachment.id)} alt={attachment.name} />
    {/if}
    {#if quote}
      <div class="hl-pref-title"><Icon name="quote" size={12} /> {quote.author === 'you' ? 'You wrote' : 'The agent wrote'}<span class="hl-pref-hint">click to find it</span></div>
      <div class="hl-pref-quote">{quote.text}</div>
    {:else}
    <div class="hl-pref-title"><Icon name={broken ? 'triangle-alert' : icon} size={12} /> {cardTitle}</div>
    {#if detail}<div class="hl-pref-detail">{detail}</div>{/if}
    {/if}
    {#if broken}<div class="hl-pref-problem">Broken: {info?.problem ?? 'it no longer resolves'}.</div>{/if}
    {#if !info && !live}<div class="hl-pref-detail">{ref.kind}: {ref.id}</div>{/if}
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
    color: var(--text); font: var(--type-code)/1.45 var(--mono); border-radius: 4px;
    white-space: nowrap; user-select: all; cursor: default;
  }
  .hl-pref[data-ref-kind="quote"] { max-width: 46ch; }
  .hl-pref.is-open { cursor: pointer; }
  .hl-pref.is-open:hover { background: color-mix(in srgb, var(--primary) 20%, transparent); }
  .hl-pref :global(svg) { flex: none; color: var(--primary); }
  .hl-pref-label { overflow: hidden; text-overflow: ellipsis; }
  .hl-pref.is-broken { border-color: var(--warn); background: color-mix(in srgb, var(--warn) 12%, transparent); }
  .hl-pref.is-broken :global(svg) { color: var(--warn); }
  .hl-pref.is-broken .hl-pref-label { text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--warn) 70%, transparent); }
  .hl-pref-pic { flex: none; display: block; height: 1.5em; width: auto; max-width: 4.5em; object-fit: cover; border: 1px solid var(--border); border-radius: 2px; }
  /* Quiet at rest: the × keeps its small place (so the chip never jumps under the pointer) but only shows on hover
     or when it has the keyboard focus. Its padding pays for the room, so the chip reads the same at rest. */
  .hl-pref.can-remove { padding-right: 1px; }
  .hl-pref-x {
    flex: none; display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px; margin-left: 1px; padding: 0;
    border: 0; background: none; color: var(--muted); opacity: 0; cursor: pointer;
  }
  .hl-pref:hover .hl-pref-x, .hl-pref:focus-within .hl-pref-x { opacity: 1; }
  .hl-pref .hl-pref-x :global(svg) { color: inherit; }
  .hl-pref-x:hover { color: var(--error); }
  .hl-pref-card {
    position: fixed; z-index: 90; width: 320px; max-width: calc(100vw - 16px); padding: 8px 10px;
    background: var(--panel, #1c1814); border: 1px solid var(--border-strong); box-shadow: 0 8px 24px color-mix(in srgb, var(--black) 45%, transparent);
    font: var(--type-hint)/1.45 var(--chat); color: var(--text); pointer-events: none;
  }
  .hl-pref-card.is-quote { pointer-events: auto; width: 380px; }
  .hl-pref-quote { margin-top: 5px; max-height: 220px; overflow: auto; white-space: pre-wrap; word-break: break-word; color: var(--text); border-left: 2px solid var(--primary); padding-left: 8px; }
  .hl-pref-hint { margin-left: auto; font-weight: 400; color: var(--muted); font-size: var(--type-hint); }
  .hl-pref-title { display: flex; gap: 6px; align-items: center; font-weight: 600; word-break: break-all; }
  .hl-pref-detail { color: var(--muted); margin-top: 3px; word-break: break-all; }
  .hl-pref-problem { color: var(--warn); margin-top: 3px; }
  .hl-pref-thumb { display: block; max-width: 100%; max-height: 150px; margin-bottom: 6px; border: 1px solid var(--border); }
</style>
