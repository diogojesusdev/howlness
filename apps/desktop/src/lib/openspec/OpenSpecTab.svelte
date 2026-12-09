<script lang="ts">
import { untrack } from 'svelte';
import { readSize, writeSize } from '../layout';
import Icon from '../components/Icon.svelte';
import ResizeHandle from '../components/ResizeHandle.svelte';
import Spinner from '../components/Spinner.svelte';
import ChangeDetail from './ChangeDetail.svelte';
import ChangeList from './ChangeList.svelte';
import NewChangeDialog from './NewChangeDialog.svelte';
import OpenSpecSettings from './OpenSpecSettings.svelte';
import CliHint from './CliHint.svelte';
import SpecBrowser from './SpecBrowser.svelte';
import ValidationPanel from './ValidationPanel.svelte';
import StoreVersion from './StoreVersion.svelte';
import { openspec } from './openspec.svelte';
import './openspec.css';

/** The OpenSpec tab of a scope whose folder is an OpenSpec root: changes, their stages and sessions, specs, validate and settings. */
let { scopeId }: { scopeId: string } = $props();

let splitWidth = $state(readSize('openspec', 280, 200, 480));
let creating = $state(false);

// Only the scope id drives the attach: what attach reads (overview, view, detail) changes when its own loads land.
$effect(() => {
  const id = scopeId;
  return untrack(() => openspec.attach(id));
});

const overview = $derived(openspec.scopeId === scopeId ? openspec.overview : null);
const info = $derived(overview?.info ?? null);

async function validate(change: string | null) {
  await openspec.open({ kind: 'validate' });
  await openspec.validate(change);
}
</script>

<div class="os-tab">
  <div class="hl-split" style={`--split-rail:${splitWidth}px`}>
    <div class="hl-split-rail os-rail">
      <div class="os-rail-head">
        <span class="os-rail-id">
          <Icon name="layers" size={13} />
          {#if info?.storeId}<span title="Planning store id (.openspec-store/store.yaml)">store {info.storeId}</span>{:else}<span>OpenSpec</span>{/if}
          {#if overview}<span class="ws-faint" title={overview.schema.error ?? `Schema ${overview.schema.name} (${overview.schema.source})`}>· {overview.schema.name}</span>{/if}
        </span>
        <StoreVersion {scopeId} compact align="left" />
        <span class="grow"></span>
        <button type="button" class="ws-btn-tiny" title="Start a new change with Propose" onclick={() => (creating = true)}>
          <Icon name="plus" size={12} />New change
        </button>
        <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="OpenSpec settings" title="Stage skills, prompts and models"
          aria-pressed={openspec.view?.kind === 'settings'} onclick={() => void openspec.open({ kind: 'settings' })}>
          <Icon name="settings" size={12} />
        </button>
        <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Reload" title="Reload" onclick={() => void openspec.refresh()}>
          <Icon name="rotate-cw" size={12} />
        </button>
      </div>
      {#if overview?.schema.error}
        <div class="os-banner warn small" role="status">{overview.schema.error}</div>
      {/if}
      <div class="hl-scroll">
        {#if overview}
          <ChangeList {overview} view={openspec.view} onOpen={(view) => void openspec.open(view)} />
        {:else if openspec.error}
          <div class="os-banner err" role="alert">{openspec.error}</div>
        {:else}
          <p class="ws-faint small os-pad"><Spinner size={11} /> Reading openspec/…</p>
        {/if}
      </div>
      <div class="os-rail-foot">
        {#if info?.cli && !info.cli.found}
          <CliHint compact />
        {/if}
        <button type="button" class="ws-btn-small" onclick={() => void validate(null)} disabled={openspec.validating}>
          {#if openspec.validating}<Spinner size={11} />{:else}<Icon name="list-checks" size={12} />{/if}Validate all
        </button>
        {#if info?.cli?.found && info.cli.version}<span class="ws-faint small" title={info.cli.path ?? ''}>CLI {info.cli.version}</span>{/if}
      </div>
    </div>
    <ResizeHandle class="hl-split-div" value={splitWidth} min={200} max={480} label="Resize the changes panel"
      onchange={(value) => { splitWidth = value; writeSize('openspec', value); }} />
    <div class="hl-split-main os-main">
      {#if openspec.view?.kind === 'validate'}
        <ValidationPanel report={openspec.validation} running={openspec.validating} doctor={openspec.doctor} doctoring={openspec.doctoring}
          onRun={() => void openspec.validate(openspec.validation?.change ?? null)} onDoctor={() => void openspec.runDoctor()}
          onOpenChange={(id) => void openspec.open({ kind: 'change', id })} />
      {:else if openspec.view?.kind === 'settings'}
        <OpenSpecSettings />
      {:else if openspec.detailError}
        <div class="os-banner err" role="alert">{openspec.detailError}</div>
      {:else if openspec.view?.kind === 'change' && openspec.detail}
        <ChangeDetail detail={openspec.detail} {scopeId} onValidate={(change) => void validate(change)} />
      {:else if openspec.view?.kind === 'spec' && openspec.spec}
        <SpecBrowser spec={openspec.spec} />
      {:else if openspec.detailLoading}
        <p class="ws-faint small"><Spinner size={11} /> Opening…</p>
      {:else}
        <div class="hl-empty" style="height:auto">
          <div class="hl-empty-card">
            <h2>OpenSpec</h2>
            <p>Pick a change or a spec on the left.</p>
          </div>
        </div>
      {/if}
    </div>
  </div>
</div>

{#if creating}
  <NewChangeDialog {scopeId} onClose={() => (creating = false)} onCreated={(change) => void openspec.open({ kind: 'change', id: change })} />
{/if}
