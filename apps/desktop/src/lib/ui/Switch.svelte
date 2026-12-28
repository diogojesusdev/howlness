<script lang="ts">
/**
 * On or off, taking effect at once. One look for every such setting: a skill, a server, a hook, an option.
 * Ticking items to act on them together (pick these comments, import these folders) is a checkbox, not this.
 *
 * `label` always names it for assistive technology; `text` also writes words beside it, and then they are part of the
 * click target. `onchange` gets the value asked for: without `bind:checked` the switch waits for the caller to flip it.
 */
import Spinner from '../components/Spinner.svelte';

let {
  checked = $bindable(false),
  label,
  text,
  title,
  disabled = false,
  busy = false,
  class: extra = '',
  onchange,
  ...rest
}: {
  checked?: boolean;
  /** What is switched: "Secret guard", "Notifications". Never "On". */
  label: string;
  /** Words shown beside the switch. */
  text?: string;
  /** Hover text for the app's own tooltip. */
  title?: string;
  disabled?: boolean;
  busy?: boolean;
  class?: string;
  onchange?: (next: boolean) => void;
  [key: string]: unknown;
} = $props();

function flip(event: MouseEvent): void {
  event.stopPropagation();
  const next = !checked;
  if (onchange) onchange(next);
  else checked = next;
}
</script>

<button type="button" role="switch" {...rest} class={`hl-switch ${extra}`.trim()} aria-checked={checked} aria-label={label} aria-busy={busy || undefined}
  data-tip={title} disabled={disabled || busy} onclick={flip}>
  <span class="hl-switch-track" aria-hidden="true"><span class="hl-switch-knob">{#if busy}<Spinner size={8} />{/if}</span></span>
  {#if text}<span class="hl-switch-text">{text}</span>{/if}
</button>
