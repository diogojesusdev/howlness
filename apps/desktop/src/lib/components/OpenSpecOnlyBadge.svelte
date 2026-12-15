<script lang="ts">
/** Marks a hook that only has a meaning in an OpenSpec workspace: other workspaces never list it. */
import Icon from './Icon.svelte';
</script>

<span class="ri-badge os-only" title="Only for OpenSpec workspaces. Other workspaces do not list this hook.">
  <Icon name="layers" size={10} /> OpenSpec only
</span>
