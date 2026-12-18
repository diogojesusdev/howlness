<script lang="ts">
import NewChangeDialog from './NewChangeDialog.svelte';
import { newChange } from './newChange.svelte';

/**
 * Renders the Jira "pick the PBI" dialog of the New-change flow once for the whole app, so the workspace header's
 * "New change…" button and the rail's OpenSpec workspace + menu can both open it (see `newChange.svelte.ts`).
 */
</script>

{#if newChange.scopeId}
  {@const scopeId = newChange.scopeId}
  <NewChangeDialog baseUrl={newChange.jiraBase} onClose={() => newChange.close()} onConfirm={(issue) => void newChange.confirm(scopeId, issue)} />
{/if}
