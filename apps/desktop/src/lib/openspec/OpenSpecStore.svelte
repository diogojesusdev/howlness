<script lang="ts">
import Button from '../ui/Button.svelte';
import { untrack } from 'svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import CliHint from './CliHint.svelte';
import MemorySection from './MemorySection.svelte';
import OpenSpecSettings from './OpenSpecSettings.svelte';
import SpecBrowser from './SpecBrowser.svelte';
import ValidationPanel from './ValidationPanel.svelte';
import WorkspaceRepos from './WorkspaceRepos.svelte';
import { openspec } from './openspec.svelte';

export type StoreSection = 'specs' | 'repos' | 'validate' | 'settings' | 'memory';

/**
 * The "OpenSpec artifacts" page tab: what belongs to the whole openspec/ folder rather than one
 * change. The main specs, validation (`openspec validate`), the stage settings and the agent memory.
 * `change` is the change the OpenSpec progress column shows, so validation can be run for just that one.
 */
let { scopeId, change = null, section = $bindable('specs'), hideSpecs = false, onOpenChange }: { scopeId: string; change?: string | null; section?: StoreSection; hideSpecs?: boolean; onOpenChange: (id: string) => void } = $props();

let specOpen = $state(false);

// Only the scope id drives the attach: what attach reads (overview, view, detail) changes when its own loads land.
$effect(() => {
  const id = scopeId;
  return untrack(() => openspec.attach(id));
});

$effect(() => {
  if (section === 'validate') void untrack(() => openspec.open({ kind: 'validate' }));
  else if (section === 'settings') void untrack(() => openspec.open({ kind: 'settings' }));
});

const overview = $derived(openspec.scopeId === scopeId ? openspec.overview : null);
const info = $derived(overview?.info ?? null);

const SECTIONS: Array<{ id: StoreSection; label: string }> = [
  { id: 'specs', label: 'Specs' },
  { id: 'repos', label: 'Code repos' },
  { id: 'validate', label: 'Validate' },
  { id: 'settings', label: 'Settings' },
  { id: 'memory', label: 'Memory' },
];

function pick(next: StoreSection) {
  section = next;
  specOpen = false;
}

async function openSpec(id: string) {
  specOpen = true;
  await openspec.open({ kind: 'spec', id });
}
</script>

<div class="os-store">
  <div class="ws-seg os-store-nav" role="group" aria-label="Store sections">
    {#each SECTIONS.filter((item) => !(hideSpecs && item.id === 'specs')) as item (item.id)}
      <button type="button" aria-pressed={section === item.id} onclick={() => pick(item.id)}>{item.label}</button>
    {/each}
  </div>
  {#if info?.cli && !info.cli.found}<CliHint compact />{/if}

  {#if section === 'specs'}
    {#if specOpen}
      <Button size="sm" class="os-store-back" onclick={() => (specOpen = false)}><Icon name="arrow-left" size={12} />All specs</Button>
      {#if openspec.detailError}
        <div class="os-banner err" role="alert">{openspec.detailError}</div>
      {:else if openspec.spec}
        <SpecBrowser spec={openspec.spec} />
      {:else}
        <p class="ws-faint small"><Spinner size={11} /> Opening…</p>
      {/if}
    {:else if !overview}
      <p class="ws-faint small"><Spinner size={11} /> Reading openspec/…</p>
    {:else if overview.specs.length === 0}
      <p class="ws-faint small">No capabilities in openspec/specs yet.</p>
    {:else}
      <nav class="os-list" aria-label="OpenSpec specs">
        {#each overview.specs as spec (spec.id)}
          <button type="button" class="os-row" onclick={() => void openSpec(spec.id)}>
            <Icon name="file-text" size={13} />
            <span class="os-row-main"><span class="os-row-title">{spec.id}</span></span>
            <span class="os-row-count" title="Requirements">{spec.requirements}</span>
          </button>
        {/each}
      </nav>
    {/if}
  {:else if section === 'repos'}
    <WorkspaceRepos {scopeId} />
  {:else if section === 'validate'}
    <div class="os-store-actions">
      <Button disabled={openspec.validating} onclick={() => void openspec.validate(null)}>
        {#if openspec.validating}<Spinner size={11} />{:else}<Icon name="list-checks" size={12} />{/if}Validate all
      </Button>
      {#if change}
        <Button disabled={openspec.validating} title={`openspec validate ${change}`} onclick={() => void openspec.validate(change)}>
          <Icon name="list-checks" size={12} />Validate this change
        </Button>
      {/if}
    </div>
    <ValidationPanel report={openspec.validation} running={openspec.validating} doctor={openspec.doctor} doctoring={openspec.doctoring}
      onRun={() => void openspec.validate(openspec.validation?.change ?? null)} onDoctor={() => void openspec.runDoctor()} {onOpenChange} />
  {:else if section === 'settings'}
    <OpenSpecSettings />
  {:else}
    <MemorySection {scopeId} />
  {/if}
</div>
