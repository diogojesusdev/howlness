<script lang="ts">
import Button from '../ui/Button.svelte';
import Chip from '../ui/Chip.svelte';
import Select from '../ui/Select.svelte';
import {
  checkNote, cliUpdateReady, compareVersions, skillsSourceNote, standingText, storeActionVerb, storeChoiceDisabled,
  updateBothTarget, versionsBehind,
} from './versionInfo';
import type { VersionCheck } from './versionCheck.svelte';
import './extras.css';

/**
 * The OpenSpec version checker: the CLI on this machine and this folder's OpenSpec resources, one compact row each
 * with its own update, and one primary "Update both" when the CLI and the folder are both behind the newest version
 * (the CLI first, then the folder's skills through npx). The newest version and the check state show once in the
 * header; the explanations (where the folder's version came from, how an update runs) live in the rows' tooltips.
 * Shared by the Validate tab's panel and the Workspace settings version tag's popover so the two never drift.
 */
let { vc, title, checkLabel, checkTip }: {
  vc: VersionCheck;
  title: string;
  checkLabel: string;
  checkTip: string;
} = $props();

const versions = $derived(vc.versions);
const check = $derived(vc.check);
const latest = $derived(vc.latest);
const cliVersion = $derived(versions?.cli?.found ? versions.cli.version : null);
const storeVersion = $derived(versions?.store.version ?? null);
const behind = $derived(versionsBehind(versions, check));
const chip = $derived(latest ? standingText(behind ? 'behind' : 'latest', latest) : '');
const bothTarget = $derived(updateBothTarget(versions, check));
const cliCommand = $derived(check?.cli.command ?? '');
/** The CLI is behind the newest version known (a stale check right after an update no longer counts). */
const cliBehind = $derived(!!cliVersion && (!latest || compareVersions(latest, cliVersion) > 0));
const cliReady = $derived(cliUpdateReady(check) && cliBehind);
const cliManual = $derived(!!check?.cli.updateAvailable && !check.cli.canUpdate && cliBehind);
const statusNote = $derived(checkNote(check) || (latest && check?.cli.error && cliVersion ? check.cli.error : ''));
const storeDisabled = $derived(!!versions && storeChoiceDisabled(vc.choice, storeVersion, versions.store.minimum));

const cliTip = $derived(versions ? (versions.cli?.found
  ? `The OpenSpec CLI installed on this machine.${check?.cli.error ? ` ${check.cli.error}` : ''}`
  : `${versions.cli?.error ?? 'The OpenSpec CLI was not found on PATH.'} Skills still update through npx.`) : '');
const storeTip = $derived(versions ? [
  skillsSourceNote(versions),
  versions.behind && cliVersion ? `Your CLI (${cliVersion}) is newer than this folder's skills.` : '',
  'Updating runs that version\'s openspec update through npx; your installed CLI stays as it is. Review and commit the changed files.',
].filter(Boolean).join(' ') : '');
</script>

<header class="os-version-head">
  <strong>{title}</strong>
  {#if versions && chip}<Chip tone={behind ? 'warn' : 'ok'}>{chip}</Chip>{/if}
  <span class="grow"></span>
  <Button size="sm" icon="rotate-cw" busy={vc.busy === 'check'} disabled={vc.busy !== null} onclick={() => void vc.checkNow()} title={checkTip}>{checkLabel}</Button>
</header>
{#if versions}
  <div class="os-version-rows">
    <div class="os-version-row">
      <span class="os-version-row-label">CLI</span>
      {#if cliVersion}
        <strong class="os-version-row-value" data-tip={cliTip}>v{cliVersion}</strong>
      {:else}
        <span class="os-version-row-value ws-faint" data-tip={cliTip}>not installed</span>
      {/if}
      <div class="os-version-row-actions">
        {#if cliReady}
          <Button busy={vc.busy === 'cli'} disabled={vc.busy !== null} onclick={() => (vc.confirm = 'cli')} title={`Runs ${cliCommand} to update the OpenSpec CLI`}>Update</Button>
        {:else if cliManual}
          <span class="ws-faint small">Update it yourself: <code>{cliCommand}</code></span>
        {/if}
      </div>
    </div>
    <div class="os-version-row">
      <span class="os-version-row-label">Workspace</span>
      {#if storeVersion}
        <strong class="os-version-row-value" data-tip={storeTip}>v{storeVersion}{versions.store.minimum ? '+' : ''}</strong>
      {:else if versions.store.hasSkills}
        <span class="os-version-row-value ws-faint" data-tip={storeTip}>version unknown</span>
      {:else}
        <span class="os-version-row-value ws-faint" data-tip={storeTip}>no skills</span>
      {/if}
      <div class="os-version-row-actions">
        {#if vc.options.length > 0}
          <div class="os-version-select">
            <Select options={vc.options} value={vc.choice} onchange={(next) => (vc.picked = next)} disabled={vc.busy !== null} ariaLabel="OpenSpec version for this folder's resources" />
          </div>
          <Button
            busy={vc.busy === 'store'}
            disabled={vc.busy !== null || storeDisabled}
            onclick={() => (vc.confirm = 'store')}
            title={storeDisabled ? `This folder's OpenSpec resources are already v${vc.choice}` : `${storeActionVerb(vc.choice, storeVersion)} this folder's OpenSpec resources to v${vc.choice} through npx. Review and commit the changed files.`}>{storeActionVerb(vc.choice, storeVersion)}</Button>
        {:else}
          <span class="ws-faint small">Check for updates to pick a version</span>
        {/if}
      </div>
    </div>
  </div>
  {#if vc.busy === 'check' && !check}
    <p class="ws-faint small">Checking the newest version on npm…</p>
  {:else if statusNote}
    <p class="ws-faint small" role="status">{statusNote}</p>
  {/if}
  {#if vc.confirm}
    <div class="os-version-step warn">
      {#if vc.confirm === 'cli'}
        <span>Run <code>{cliCommand}</code>?</span>
        <span class="os-version-actions">
          <Button onclick={() => void vc.updateCli()}>Update CLI</Button>
          <Button variant="ghost" onclick={() => (vc.confirm = null)}>Cancel</Button>
        </span>
      {:else if vc.confirm === 'store'}
        <span>Rewrites this folder's OpenSpec skill files with v{vc.choice}.</span>
        <span class="os-version-actions">
          <Button variant="primary" onclick={() => void vc.updateStore()}>Rewrite skills</Button>
          <Button variant="ghost" onclick={() => (vc.confirm = null)}>Cancel</Button>
        </span>
      {:else}
        <span>Updates the OpenSpec CLI, then rewrites this folder's OpenSpec skill files with v{bothTarget ?? latest}.</span>
        <span class="os-version-actions">
          <Button variant="primary" onclick={() => void vc.updateBoth()}>Update both</Button>
          <Button variant="ghost" onclick={() => (vc.confirm = null)}>Cancel</Button>
        </span>
      {/if}
    </div>
  {:else if bothTarget}
    <div class="os-version-both">
      <Button variant="primary" busy={vc.busy === 'both'} disabled={vc.busy !== null} onclick={() => (vc.confirm = 'both')}
        title={`Updates the OpenSpec CLI, then rewrites this folder's OpenSpec skills with v${bothTarget}. Review and commit the changed files.`}>Update both to v{bothTarget}</Button>
    </div>
  {/if}
  {#if vc.error}<div class="os-banner err small" role="alert">{vc.error}</div>{/if}
  {#if vc.output}<pre class="os-version-out">{vc.output}</pre>{/if}
{:else}
  <p class="ws-faint small">Reading this folder's OpenSpec version…</p>
{/if}
