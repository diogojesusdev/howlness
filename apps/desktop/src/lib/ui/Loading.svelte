<script lang="ts">
/** The one way to say "wait": a spinner and "Loading <what>…". `center` puts it in the middle of an empty pane. */
import Spinner from '../components/Spinner.svelte';

let { what, center = false, class: extra = '' }: {
  /** Lower case: "branches", "the diff", "your memory". */
  what: string;
  center?: boolean;
  class?: string;
} = $props();
</script>

<p class={`hl-loading ${center ? 'hl-loading-center' : ''} ${extra}`.trim()} role="status"><Spinner size={12} /> Loading {what}…</p>
