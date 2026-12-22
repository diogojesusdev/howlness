<script lang="ts" generics="T extends string">
/**
 * One choice out of two to five, all visible: how a thing is shown (Diff | Editor) or what a setting is
 * (Off | Ask | On). It stays on the page it is on. Moving to another page or section is a `Tab`.
 * Arrow keys move the choice, like any radio group.
 */
import type { IconName } from '../icons';
import Icon from '../components/Icon.svelte';

let {
  options,
  value,
  onchange,
  label,
  size = 'md',
  disabled = false,
  class: extra = '',
  ...rest
}: {
  options: readonly { value: T; label: string; icon?: IconName; title?: string; count?: number; dot?: string; disabled?: boolean; [key: `data-${string}`]: unknown }[];
  value: T | null | undefined;
  onchange: (next: T) => void;
  /** What is being chosen, for assistive technology. */
  label: string;
  /** `sm` is the compact toolbar height (24px), `md` the button height (30px). */
  size?: 'sm' | 'md';
  disabled?: boolean;
  class?: string;
  [key: string]: unknown;
} = $props();

let group = $state<HTMLElement | null>(null);
const chosen = $derived(options.findIndex((option) => option.value === value));

function key(event: KeyboardEvent): void {
  const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
  if (!step || disabled) return;
  event.preventDefault();
  let index = chosen;
  for (let tries = 0; tries < options.length; tries += 1) {
    index = (index + step + options.length) % options.length;
    if (!options[index]!.disabled) break;
  }
  const next = options[index]!;
  if (next.disabled || next.value === value) return;
  onchange(next.value);
  group?.querySelectorAll<HTMLElement>('[role="radio"]')[index]?.focus();
}
</script>

<div {...rest} class={`hl-seg hl-seg-${size} ${extra}`.trim()} role="radiogroup" aria-label={label} tabindex="-1" bind:this={group} onkeydown={key}>
  {#each options as option, index (option.value)}
    {@const on = option.value === value}
    {@const { value: _value, label: text, icon, title, count, dot, disabled: off, ...attrs } = option}
    <button type="button" role="radio" {...attrs} aria-checked={on} class:on data-tip={title} disabled={disabled || off}
      tabindex={on || (chosen < 0 && index === 0) ? 0 : -1} onclick={() => { if (!on) onchange(option.value); }}>
      {#if icon}<Icon name={icon} size={12} />{/if}{text}{#if dot}<span class={`os-env-dot ${dot}`} aria-hidden="true"></span>{/if}{#if count !== undefined}<span class="hl-seg-count">{count}</span>{/if}
    </button>
  {/each}
</div>
