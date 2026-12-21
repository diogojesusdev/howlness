<script lang="ts">
/**
 * The dropdown. Wraps the app's searchable select: the list gets a filter input once it is long
 * (`searchThreshold`, default 8) and the keyboard works like a native select. Use it instead of a
 * native `<select>` for any choice the user makes in the UI.
 * Props: `options` ({ value, label, hint?, tip?, keywords? }[]), `value`, `onchange(value)`, `placeholder`,
 * `searchPlaceholder`, `searchThreshold`, `emptyLabel`, `disabled`, `ariaLabel`, `onsearch`.
 */
import type { ComponentProps } from 'svelte';
import SearchSelect from '../components/SearchSelect.svelte';

let props: ComponentProps<typeof SearchSelect> = $props();
</script>

<SearchSelect {...props} />
