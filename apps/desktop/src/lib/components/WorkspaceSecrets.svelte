<script lang="ts">
import Card from '../ui/Card.svelte';
import SecretsList from './SecretsList.svelte';

/**
 * Workspace settings → Secrets: the same list the composer's 🔑 popover draws, with room to explain what the agent
 * gets. A plain component rather than a `Lazy` screen: it is one list and two paragraphs, and the list is already
 * fetched for the composer, so code-splitting it would buy nothing.
 */
let { scopeId }: { scopeId: string } = $props();
</script>

<div class="ws-secrets-page">
  <Card as="section" aria-label="Secrets of this workspace" icon="key-round" title="Secrets of this workspace">
    <p class="ws-faint small">
      A value stays on this computer: the agent only ever learns the <b>name</b>, and uses it as <code>$NAME</code> in a shell
      command or a prompt (for example <code>$TOKEN</code>). Nothing secret is written into the chat, the timeline, a log line
      or a link. Reveal a value only when you want to read it, and edit one by putting the same name in the fields again.
    </p>
    <p class="ws-faint small">
      Every session of this workspace can use these. Deleting a secret asks nothing and cannot be undone: to bring one back,
      enter it again.
    </p>
    <SecretsList {scopeId} />
  </Card>
</div>

<style>
  .ws-secrets-page { display: flex; flex-direction: column; gap: 12px; max-width: 720px; min-width: 0; }
  .ws-secrets-page :global(.ws-secrets-body) { gap: 8px; }
  /* On the page the fields get the room the popover does not have: the name, the value, and the button. */
  .ws-secrets-page :global(.ws-secrets-fields) { max-width: 640px; }
</style>
