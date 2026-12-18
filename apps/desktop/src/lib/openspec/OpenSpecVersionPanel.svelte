<script lang="ts">
import Button from '../ui/Button.svelte';
import { VersionCheck } from './versionCheck.svelte';
import VersionCliUpdate from './VersionCliUpdate.svelte';
import VersionFacts from './VersionFacts.svelte';
import VersionPicker from './VersionPicker.svelte';
import './extras.css';

/**
 * The OpenSpec version checker of the Validate tab: the folder's OpenSpec resources and the CLI, each against the
 * newest version on npm, and the two updates (the folder's resources to any version through npx, the CLI to latest).
 * Opening the Validate tab is the user asking, so the network check runs once when the tab opens; "Check again" asks
 * for it again. Validation itself lives in `ValidationPanel` and never waits for this.
 */
let { scopeId }: { scopeId: string } = $props();

const vc = new VersionCheck();
/** The prop as a value: a parent that rebuilds the object it reads it from must not re-run the load below. */
const scopeKey = $derived(scopeId);
$effect(() => {
  const id = scopeKey;
  void (async () => {
    await vc.attach(id);
    if (vc.scopeId === id) await vc.checkNow();
  })();
});
</script>

<section class="os-version-check" aria-label="OpenSpec version">
  <header class="os-version-head">
    <strong>OpenSpec version</strong>
    <span class="grow"></span>
    <Button size="sm" icon="rotate-cw" busy={vc.busy === 'check'} disabled={vc.busy !== null} onclick={() => void vc.checkNow()} title="Ask npm for the newest OpenSpec version (uses the network)">Check again</Button>
  </header>
  {#if vc.versions}
    <VersionFacts versions={vc.versions} check={vc.check} />
    {#if vc.busy === 'check' && !vc.check}<p class="ws-faint small">Checking the newest version on npm…</p>{/if}
    <VersionCliUpdate {vc} />
    <VersionPicker {vc} />
    {#if vc.error}<div class="os-banner err small" role="alert">{vc.error}</div>{/if}
    {#if vc.output}<pre class="os-version-out">{vc.output}</pre>{/if}
  {:else}
    <p class="ws-faint small">Reading this folder's OpenSpec version…</p>
  {/if}
</section>
