<script lang="ts">
/**
 * One big answer in a dialog that asks "which of these?": an icon, what it does, and a sentence about it. Pressing it is
 * the answer, so the dialog needs no main button. Stack them in `<div class="hl-choices">`.
 */
import type { Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';
import type { IconName } from '../icons';

let { icon, title, danger = false, disabled = false, onclick, children }: {
  icon: IconName;
  title: string;
  /** This answer loses something for good. */
  danger?: boolean;
  disabled?: boolean;
  onclick: () => void;
  children?: Snippet;
} = $props();
</script>

<button type="button" class={`hl-choice ${danger ? 'danger' : ''}`.trim()} {disabled} {onclick}>
  <span class="hl-choice-icon"><Icon name={icon} size={16} /></span>
  <span class="hl-choice-text"><strong>{title}</strong>{#if children}<small>{@render children()}</small>{/if}</span>
</button>
