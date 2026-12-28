<script lang="ts">
import type { RepoTarget, Scope } from '@howlness/protocol';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Dialog from '../ui/Dialog.svelte';
import Field from '../ui/Field.svelte';
import Input from '../ui/Input.svelte';
import Icon from './Icon.svelte';
import RepoPicker from './RepoPicker.svelte';

/**
 * Creating a multi-repo workspace, or changing which repos one holds (ADR-0062). It lists the repos and folders already
 * added: a repo belongs to at most one multi-repo workspace, so one taken elsewhere is shown but cannot be ticked. A repo
 * or folder not added yet can be added from here, and comes back ticked.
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
/** The add form under the list is open: at once when there is nothing to tick yet. Never tied to the list itself, or
 *  the form would vanish in the middle of its own add when the new workspace arrives. */
// svelte-ignore state_referenced_locally
let adding = $state(candidates.length === 0);

function close(): void {
  if (!busy) onClose();
}

/**
 * A repo or folder that is not a workspace yet, added from here the way the rail's Add does it, and ticked. One already
 * added comes back as it is and is ticked too, unless it is in another multi-repo workspace. The form stays open (and
 * cleared) so several can be added in a row.
 */
async function addNew(target: RepoTarget): Promise<void> {
  error = null;
  const scope = await store.addScope(target, { select: false });
  if (scope.members) throw new Error(`${scope.label} is a multi-repo workspace itself; it cannot be inside another one`);
  if (takenElsewhere(scope)) throw new Error(`${scope.label} is already in ${groupLabel(scope.group!)}; take it out there first`);
  picked = { ...picked, [scope.id]: true };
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
      <Input value={label} placeholder="Name it, e.g. equipment-planning" maxlength={80} aria-label="Name of the multi-repo workspace"
        oninput={(event) => (label = event.currentTarget.value)} />
    </Field>
  {/if}
  {#if candidates.length > 0}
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
  <!-- A repo that is not a workspace yet is added right here, the way the rail's Add does it (HookEditor's pattern). -->
  {#if adding}
    <RepoPicker submitLabel="Add" onAdd={addNew} onCancel={() => (adding = false)}
      folderHint="Added as a workspace too, and ticked here. Sessions run in the folder itself."
      repoHint="Added as a workspace too, and ticked here. The app clones it in the background." />
  {:else}
    <div><Button size="sm" icon="plus" disabled={busy} onclick={() => (adding = true)}>Add a repo or folder</Button></div>
  {/if}
  {#if error}<div class="banner banner-error small" role="alert">{error}</div>{/if}
  {#snippet footer()}
    <Button disabled={busy} onclick={close}>Cancel</Button>
    <Button variant="primary" busy={busy} disabled={busy || (!group && !label.trim())} onclick={() => void save()}>
      <!-- A disabled button shows no tip, so it says itself what it is waiting for. -->
      {group ? 'Save' : !label.trim() ? 'Name it to create' : chosen.length > 0 ? `Create with ${chosen.length} repo${chosen.length === 1 ? '' : 's'}` : 'Create'}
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
