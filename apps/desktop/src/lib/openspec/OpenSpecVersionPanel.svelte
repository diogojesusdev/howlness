<script lang="ts">
import { VersionCheck } from './versionCheck.svelte';
import VersionChecker from './VersionChecker.svelte';
import './extras.css';

/**
 * The OpenSpec version checker of the Validate tab: the folder's OpenSpec resources and the CLI, each against the
 * newest version on npm, with an update for each and one for both. Opening the Validate tab is the user asking, so
 * the network check runs once when the tab opens; "Check again" asks for it again. Validation itself lives in
 * `ValidationPanel` and never waits for this.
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
  <VersionChecker {vc} title="OpenSpec version" checkLabel="Check again" checkTip="Ask npm for the newest OpenSpec version (uses the network)" />
</section>
