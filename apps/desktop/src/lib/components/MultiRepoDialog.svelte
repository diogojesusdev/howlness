<script lang="ts">
import type { Scope } from '@howlness/protocol';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Dialog from '../ui/Dialog.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Field from '../ui/Field.svelte';
import Input from '../ui/Input.svelte';
import Icon from './Icon.svelte';

/**
 * Creating a multi-repo workspace, or changing which repos one holds (ADR-0056). It lists the repos and folders already
 * added: a repo belongs to at most one multi-repo workspace, so one taken elsewhere is shown but cannot be ticked.
 */
let { group = null, onClose }: {
  /** The workspace whose repos are edited; null creates a new one. */
  group?: Scope | null;
  onClose: () => void;
} = $props();

// svelte-ignore state_referenced_locally
let label = $state(group?.label ?? '');
// svelte-ignore state_referenced_locally
let picked = $state<Record<string, boolean>>(Object.fromEntries((group?.members ?? []).map((id) => [id, true])));
let busy = $state(false);
let error = $state<string | null>(null);

const all = $derived(store.app?.scopes ?? []);
const candidates = $derived(all.filter((scope) => !scope.internal && !scope.background && !scope.members));
const groupLabel = (id: string) => all.find((scope) => scope.id === id)?.label ?? 'another workspace';
const chosen = $derived(candidates.filter((scope) => picked[scope.id]).map((scope) => scope.id));
const takenElsewhere = (scope: Scope) => !!scope.group && scope.group !== group?.id;

function close(): void {
  if (!busy) onClose();
}

async function save(): Promise<void> {
  busy = true;
  error = null;
  try {
    if (group) await store.setMultiRepoMembers(group.id, chosen);
    else await store.createMultiRepo(label.trim(), chosen);
    onClose();
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy = false;
  }
}
</script>

<Dialog title={group ? `Repos in ${group.label}` : 'New multi-repo workspace'} icon="layers" width={560} locked={busy} onclose={close}>
  <p class="ws-faint small">
    Every session in a multi-repo workspace knows its other repos: it checks them when a change could touch them, and it
    can see, message and start sessions there. A repo taken out becomes an ordinary workspace again.
  </p>
  {#if !group}
    <Field label="Name">
      <Input value={label} placeholder="equipment-planning" maxlength={80} aria-label="Name of the multi-repo workspace"
        oninput={(event) => (label = event.currentTarget.value)} />
    </Field>
  {/if}
  {#if candidates.length === 0}
    <EmptyState line>No repos added yet. Add each repo as a workspace first, then group them here.</EmptyState>
  {:else}
    <div class="mrd-list" role="group" aria-label="Repos in this workspace">
      {#each candidates as scope (scope.id)}
        {@const taken = takenElsewhere(scope)}
        <label class="mrd-repo" class:taken data-tip={taken ? `Already in ${groupLabel(scope.group!)}` : scope.kind === 'repo' ? `${scope.host}/${scope.repo}` : scope.path}>
          <input type="checkbox" checked={!taken && !!picked[scope.id]} disabled={taken || busy}
            onchange={(event) => (picked = { ...picked, [scope.id]: event.currentTarget.checked })} />
          <Icon name={scope.kind === 'repo' ? 'git-branch' : 'folder'} size={13} />
          <strong>{scope.label}</strong>
          <span class="ws-faint small mrd-path">{scope.kind === 'repo' ? scope.repo : scope.path}</span>
          {#if taken}<span class="ws-faint small mrd-note">in {groupLabel(scope.group!)}</span>{/if}
        </label>
      {/each}
    </div>
  {/if}
  {#if error}<div class="banner banner-error small" role="alert">{error}</div>{/if}
  {#snippet footer()}
    <Button disabled={busy} onclick={close}>Cancel</Button>
    <Button variant="primary" busy={busy} disabled={busy || (!group && !label.trim())} onclick={() => void save()}>
      {group ? 'Save' : chosen.length > 0 ? `Create with ${chosen.length} repo${chosen.length === 1 ? '' : 's'}` : 'Create'}
    </Button>
  {/snippet}
</Dialog>

<style>
  .mrd-list { display: flex; flex-direction: column; gap: 6px; max-height: 50vh; overflow: auto; }
  .mrd-repo { display: flex; align-items: center; gap: 7px; padding: 7px 10px; min-width: 0; cursor: pointer; border: 1px solid var(--border); }
  .mrd-repo:hover:not(.taken) { border-color: var(--primary); }
  .mrd-repo.taken { opacity: .55; cursor: default; }
  .mrd-repo strong { white-space: nowrap; }
  .mrd-path { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .mrd-note { white-space: nowrap; }
</style>
