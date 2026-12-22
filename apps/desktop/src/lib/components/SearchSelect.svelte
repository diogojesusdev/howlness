<script lang="ts">
import Input from '../ui/Input.svelte';
/**
 * A select for option lists that can grow long. The dropdown gets a filter
 * input as soon as it holds more than `searchThreshold` options, and the
 * keyboard works like a native select: arrows move, Enter picks, Esc closes.
 */
type Option = {
  value: string;
  label: string;
  /** Right-aligned, muted detail (context window, kind, …). */
  hint?: string;
  /** Extra text matched by the filter but not shown. */
  keywords?: string;
  /** A longer explanation, shown only on hovering the option. */
  tip?: string;
  /** Shown but not pickable. */
  disabled?: boolean;
};

import Icon from './Icon.svelte';

let {
  options,
  value = '',
  placeholder = 'Select…',
  searchPlaceholder = 'Filter…',
  searchThreshold = 8,
  emptyLabel = 'No matches',
  disabled = false,
  ariaLabel,
  onchange,
  onsearch,
}: {
  options: Option[];
  value?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  searchThreshold?: number;
  emptyLabel?: string;
  disabled?: boolean;
  ariaLabel?: string;
  onchange?: (value: string) => void;
  onsearch?: (query: string) => void;
} = $props();

/** Hints longer than this (agent descriptions) wrap under the label instead of squeezing it. */
const STACK_HINT_LENGTH = 24;
/** Widest the popup grows to fit long names. */
const MAX_POPUP_WIDTH = 520;

const listId = `hl-select-${Math.random().toString(36).slice(2, 9)}`;

let open = $state(false);
let query = $state('');
let active = $state(0);
let rootEl = $state<HTMLDivElement | null>(null);
let triggerEl = $state<HTMLButtonElement | null>(null);
let popupEl = $state<HTMLDivElement | null>(null);
let listEl = $state<HTMLDivElement | null>(null);
let searchEl = $state<HTMLInputElement | null>(null);

const current = $derived(options.find((option) => option.value === value) ?? null);
const searchable = $derived(!!onsearch || options.length > searchThreshold);
const shown = $derived.by(() => {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (onsearch || !searchable || terms.length === 0) return options;
  return options.filter((option) => {
    const haystack = `${option.label} ${option.hint ?? ''} ${option.keywords ?? ''}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
});
const activeIndex = $derived(Math.min(active, Math.max(0, shown.length - 1)));
const activeOption = $derived(shown[activeIndex] ?? null);

function openMenu() {
  if (disabled || open) return;
  open = true;
  query = '';
  onsearch?.('');
  const index = options.findIndex((option) => option.value === value);
  active = index < 0 ? 0 : index;
}

function closeMenu(refocus = false) {
  if (!open) return;
  open = false;
  query = '';
  if (refocus) triggerEl?.focus({ preventScroll: true });
}

function pick(option: Option) {
  if (option.disabled) return;
  closeMenu(true);
  if (option.value !== value) onchange?.(option.value);
}

function onTriggerKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!open) openMenu();
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (open) closeMenu(true);
    else openMenu();
  } else if (event.key === 'Escape' && open) {
    closeMenu(true);
  }
}

function onMenuKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeMenu(true);
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    active = Math.min(activeIndex + 1, Math.max(0, shown.length - 1));
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    active = Math.max(activeIndex - 1, 0);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    if (activeOption) pick(activeOption);
  }
}

function onRootFocusOut(event: FocusEvent) {
  if (!open) return;
  const next = event.relatedTarget as Node | null;
  // A null relatedTarget (scrollbar clicks, focus leaving the window) must not
  // close the list; pointerdown outside handles those cases.
  if (!next || rootEl?.contains(next)) return;
  closeMenu(false);
}

/** Fixed positioning keeps the list out of the settings scroller's clipping. */
function place() {
  const trigger = triggerEl;
  const popup = popupEl;
  if (!trigger || !popup) return;
  const rect = trigger.getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > window.innerHeight) {
    closeMenu(false);
    return;
  }
  const margin = 8;
  const gap = 4;
  const roomBelow = window.innerHeight - rect.bottom - gap - margin;
  const roomAbove = rect.top - gap - margin;
  // Stay close to the field: only flip up when there is no usable room below.
  const openBelow = roomBelow >= 180 || roomBelow >= roomAbove;
  const room = openBelow ? roomBelow : roomAbove;
  const height = Math.max(160, Math.min(340, room));
  // At least as wide as the field, growing to the content up to a cap, and always inside the viewport.
  const viewportWidth = window.innerWidth - margin * 2;
  const minWidth = Math.min(Math.max(rect.width, 240), viewportWidth);
  popup.style.minWidth = `${Math.round(minWidth)}px`;
  popup.style.maxWidth = `${Math.round(Math.min(MAX_POPUP_WIDTH, viewportWidth))}px`;
  popup.style.left = `${margin}px`;
  const width = popup.getBoundingClientRect().width;
  const left = Math.min(Math.max(margin, rect.left), window.innerWidth - width - margin);
  popup.style.left = `${Math.round(left)}px`;
  popup.style.maxHeight = `${Math.round(height)}px`;
  if (openBelow) {
    popup.style.top = `${Math.round(rect.bottom + gap)}px`;
    popup.style.bottom = 'auto';
  } else {
    // Anchor by the bottom edge so a short filtered list still hugs the field.
    popup.style.top = 'auto';
    popup.style.bottom = `${Math.round(window.innerHeight - rect.top + gap)}px`;
  }
}

$effect(() => {
  if (!open) return;
  place();
  if (searchable) searchEl?.focus({ preventScroll: true });
  else listEl?.focus({ preventScroll: true });

  const reposition = (event: Event) => {
    if (event.type === 'scroll' && popupEl?.contains(event.target as Node)) return;
    place();
  };
  window.addEventListener('scroll', reposition, true);
  window.addEventListener('resize', reposition);
  return () => {
    window.removeEventListener('scroll', reposition, true);
    window.removeEventListener('resize', reposition);
  };
});

// The popup is as wide as its content, so re-fit it when filtering changes the rows.
$effect(() => {
  if (!open) return;
  void shown;
  queueMicrotask(place);
});

$effect(() => {
  if (!open) return;
  if (shown.length === 0) return;
  const target = listEl?.querySelectorAll<HTMLElement>('[data-option]')[activeIndex];
  target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
});

$effect(() => {
  if (!open) return;
  const onPointerDown = (event: PointerEvent) => {
    if (event.target instanceof Node && rootEl?.contains(event.target)) return;
    closeMenu(false);
  };
  document.addEventListener('pointerdown', onPointerDown, true);
  return () => document.removeEventListener('pointerdown', onPointerDown, true);
});
</script>

<div class="hl-select" class:disabled bind:this={rootEl} onfocusout={onRootFocusOut}>
  <button
    type="button"
    class="hl-select-trigger"
    class:open
    bind:this={triggerEl}
    {disabled}
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-controls={open ? listId : undefined}
    aria-label={ariaLabel ? `${ariaLabel}: ${current?.label ?? placeholder}` : undefined}
    title={current?.label ?? placeholder}
    onclick={() => (open ? closeMenu(true) : openMenu())}
    onkeydown={onTriggerKeydown}
  >
    <span class="hl-select-value" class:placeholder={!current}>{current?.label ?? placeholder}</span>
    <span class="hl-select-caret"><Icon name="chevron-down" size={12} /></span>
  </button>

  {#if open}
    <div class="hl-select-pop" bind:this={popupEl}>
      {#if searchable}
        <Input bind:el={searchEl} role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list" aria-activedescendant={activeOption ? `${listId}-${activeIndex}` : undefined} aria-label={ariaLabel ? `Filter ${ariaLabel.toLowerCase()}` : 'Filter options'} placeholder={searchPlaceholder} autocomplete="off" spellcheck="false" bind:value={query} oninput={(event) => { active = 0; onsearch?.(event.currentTarget.value); }} onkeydown={onMenuKeydown} class="hl-select-search" />
      {/if}

      <div
        class="hl-select-list"
        id={listId}
        role="listbox"
        aria-label={ariaLabel}
        bind:this={listEl}
        tabindex="-1"
        aria-activedescendant={!searchable && activeOption ? `${listId}-${activeIndex}` : undefined}
        onkeydown={onMenuKeydown}
      >
        {#each shown as option, index (option.value)}
          <button
            type="button"
            class="hl-select-option"
            class:active={index === activeIndex}
            class:selected={option.value === value}
            class:stacked={(option.hint?.length ?? 0) > STACK_HINT_LENGTH}
            role="option"
            id={`${listId}-${index}`}
            aria-selected={option.value === value}
            tabindex="-1"
            data-option
            title={option.tip ? undefined : option.label}
            data-tip={option.tip ? `${option.label}\n${option.tip}` : undefined}
            disabled={option.disabled}
            onmouseenter={() => (active = index)}
            onclick={() => pick(option)}
          >
            <span class="hl-select-check" aria-hidden="true">{#if option.value === value}<Icon name="check" size={12} />{/if}</span>
            <span class="hl-select-option-label">{option.label}</span>
            {#if option.hint}<span class="hl-select-option-hint">{option.hint}</span>{/if}
          </button>
        {/each}
        {#if shown.length === 0}
          <p class="hl-select-empty" role="status">{emptyLabel}</p>
        {/if}
      </div>

      {#if searchable && query.trim() && !onsearch}
        <div class="hl-select-count" role="status" aria-live="polite">{shown.length} of {options.length}</div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .hl-select { min-width: 0; }
  .hl-select-trigger {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px 11px;
    border: 1px solid var(--border-strong);
    background: var(--surface-panel);
    color: var(--text);
    font: var(--type-control) var(--sans);
    text-align: left;
    cursor: pointer;
    transition: border-color .14s, background .14s;
  }
  .hl-select-trigger:hover:not(:disabled),
  .hl-select-trigger.open,
  .hl-select-trigger:focus-visible { outline: none; border-color: var(--primary); }
  .hl-select-trigger:disabled { opacity: .55; cursor: not-allowed; }
  .hl-select-value { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-select-value.placeholder { color: var(--muted); }
  .hl-select-caret { flex: none; color: var(--muted); }
  .hl-select-trigger.open .hl-select-caret, .hl-select-trigger:hover .hl-select-caret { color: var(--accent); }

  .hl-select-pop {
    position: fixed;
    width: max-content;
    z-index: 900;
    display: flex;
    flex-direction: column;
    background: var(--surface-panel);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-pop);
    overflow: hidden;
  }
  :global(.hl-select-search) {
    flex: none;
    width: 100%;
    padding: 8px 11px;
    border: 0;
    border-bottom: 1px solid var(--border-strong);
    background: var(--surface-sunken);
    color: var(--text);
    font: var(--type-control) var(--sans);
  }
  :global(.hl-select-search:focus) { outline: none; }
  :global(.hl-select-search::placeholder) { color: var(--faint); }
  .hl-select-list { flex: 1; min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; padding: 2px 0; }
  .hl-select-list:focus { outline: none; }
  .hl-select-option {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    width: 100%;
    padding: 7px 10px;
    border: 0;
    background: transparent;
    color: var(--text);
    font: var(--type-control) var(--sans);
    text-align: left;
    cursor: pointer;
  }
  .hl-select-option.active { background: color-mix(in srgb, var(--primary) 16%, transparent); }
  .hl-select-option.selected .hl-select-option-label { color: var(--accent); }
  .hl-select-check { flex: none; width: 13px; display: inline-flex; align-items: center; color: var(--primary); }
  /* Names wrap (two lines at most) instead of truncating, so similar model names stay distinguishable. */
  .hl-select-option-label { flex: 1; min-width: 0; overflow: hidden; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; line-height: 1.3; }
  .hl-select-option-hint { flex: none; margin-left: auto; padding-left: 8px; text-align: right; white-space: nowrap; color: var(--faint); font: var(--type-micro) var(--sans); }
  /* Long hint: label on the first line, wrapped muted hint on its own line below it. */
  .hl-select-option.stacked { flex-wrap: wrap; row-gap: 2px; }
  .hl-select-option.stacked .hl-select-option-hint {
    flex: 0 0 100%;
    box-sizing: border-box;
    padding-left: 21px;
    font: var(--type-hint) var(--sans);
    line-height: 1.35;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .hl-select-empty { margin: 0; padding: 8px 9px; color: var(--muted); font-size: var(--type-hint); }
  .hl-select-count {
    flex: none;
    padding: 3px 9px;
    border-top: 1px solid var(--border);
    color: var(--faint);
    font: var(--type-micro) var(--mono);
    text-align: right;
  }
</style>
