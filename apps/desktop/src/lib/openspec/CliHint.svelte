<script lang="ts">
import Button from '../ui/Button.svelte';
import Icon from '../components/Icon.svelte';
import { INSTALL_COMMAND } from './openspec.svelte';

/** "The OpenSpec CLI is missing" with the command that installs it. Reading still works without it. */
let { error = null, compact = false }: { error?: string | null; compact?: boolean } = $props();

let copied = $state(false);

async function copy() {
  try {
    await navigator.clipboard.writeText(INSTALL_COMMAND);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  } catch {
    copied = false;
  }
}
</script>

<div class="os-banner warn os-cli-hint" class:compact role="status">
  <Icon name="triangle-alert" size={13} />
  <span>
    <strong>OpenSpec CLI not found.</strong>
    {#if !compact}{error ? `${error} ` : ''}Browsing works without it; validation needs it.{/if}
    Install it with <code>{INSTALL_COMMAND}</code>
  </span>
  <Button size="sm" onclick={copy} title="Copy the install command">
    <Icon name={copied ? 'check' : 'copy'} size={11} />{copied ? 'Copied' : 'Copy'}
  </Button>
</div>
