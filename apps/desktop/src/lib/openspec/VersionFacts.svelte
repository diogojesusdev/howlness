<script lang="ts">
import type { OpenSpecUpdateCheck, OpenSpecVersions } from '@howlness/protocol';
import Chip from '../ui/Chip.svelte';
import { checkNote, latestVersion, skillsSourceNote, standingText, versionStanding } from './versionInfo';

/**
 * The two versions of an OpenSpec folder side by side — the folder's OpenSpec resources (its skills) and the CLI on
 * this machine — each with how it stands against the newest version on npm. Shared by the Workspace settings tag's
 * popover and the Validate tab's version checker so the two never word it differently.
 */
let { versions, check }: { versions: OpenSpecVersions; check: OpenSpecUpdateCheck | null } = $props();

const storeVersion = $derived(versions.store.version);
const cliVersion = $derived(versions.cli?.found ? versions.cli.version : null);
const latest = $derived(latestVersion(check));
const skills = $derived(versionStanding(storeVersion, latest));
const cli = $derived(versionStanding(cliVersion, latest));
const note = $derived(checkNote(check));
</script>

<dl class="os-version-facts">
  <dt>OpenSpec</dt>
  <dd>
    {#if storeVersion}<strong>v{storeVersion}{versions.store.minimum ? '+' : ''}</strong>{:else}<span class="ws-faint">version unknown</span>{/if}
    {#if check && (skills === 'latest' || skills === 'behind')}<Chip tone={skills === 'latest' ? 'ok' : 'warn'}>{standingText(skills, latest)}</Chip>{/if}
    {#if versions.behind && cliVersion}<span class="note">Your CLI ({cliVersion}) is newer than this folder's skills.</span>{/if}
    <span class="note">{skillsSourceNote(versions)}</span>
  </dd>
  <dt>CLI</dt>
  <dd>
    {#if cliVersion}<strong>v{cliVersion}</strong>{:else}<span class="ws-faint">not installed</span>{/if}
    {#if check && (cli === 'latest' || cli === 'behind')}<Chip tone={cli === 'latest' ? 'ok' : 'warn'}>{standingText(cli, latest)}</Chip>{/if}
    {#if check?.cli.error && cliVersion}<span class="note">{check.cli.error}</span>{/if}
    {#if !cliVersion}<span class="note">Skills still update through npx.</span>{/if}
  </dd>
</dl>
{#if note}<p class="ws-faint small os-version-note" role="status">{note}</p>{/if}
