<script lang="ts">
import EmptyState from '../ui/EmptyState.svelte';
import SearchField from '../ui/SearchField.svelte';
import MenuButton from '../ui/MenuButton.svelte';
import MenuItem from '../ui/MenuItem.svelte';
import Switch from '../ui/Switch.svelte';
import { confirmAction } from '../ui/confirm.svelte';
import Input from '../ui/Input.svelte';
import Textarea from '../ui/Textarea.svelte';
import Tab from '../ui/Tab.svelte';
import Select from '../ui/Select.svelte';
import Card from '../ui/Card.svelte';
import Button from '../ui/Button.svelte';
import type { AssetContent, AssetInstallResult, AssetOrigin, ResourceEditState, TrackedFileContent } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import BulkUpload from './BulkUpload.svelte';
import GroupBar from './GroupBar.svelte';
import Icon from './Icon.svelte';
import ResourceActions from './ResourceActions.svelte';
import Spinner from './Spinner.svelte';
import CopilotImport from './CopilotImport.svelte';
import ResourceItem from './ResourceItem.svelte';
import ResourceTabs from './ResourceTabs.svelte';
import IconButton from '../ui/IconButton.svelte';
import { activeTab, matches } from '../resourceFilter';
import { sourceOf, sourceTabs } from '../resourceSources';
import { loadSubtab, saveSubtab } from '../subtab-store';
import HowItWorks from './HowItWorks.svelte';
import { PERSISTENT_HELP, persistentTip } from '../persistentSkills';

export interface LibraryItem {
  /** Skill name or agent id. */
  id: string;
  name: string;
  description: string;
  origin: AssetOrigin;
  source: string;
  path: string | null;
  overridesBuiltin?: boolean;
  /** A built-in that starts switched off. */
  optIn?: boolean;
  /** Switched off in Configure: listed, but not offered to sessions. */
  disabled?: boolean;
  /** Marked persistent in Configure: a session that reads it keeps its full instructions across compactions. */
  persistent?: boolean;
  /** Listed by the Copilot CLI only: switched in Copilot's own settings, edited by its file path. */
  cli?: boolean;
  /** A Copilot CLI skill howlness can read from a file, so it can be marked persistent (ADR-0100). */
  persistable?: boolean;
  /** The Copilot group (`Plugin · x`, `Copilot built in`, ...) that picks its source tab. */
  group?: string;
  edit?: ResourceEditState;
}

let {
  kind,
  title,
  blurb,
  items,
  cwd = '',
  projectCwd = '',
  copilotImport = true,
  onChanged,
}: {
  kind: 'skill' | 'agent';
  title: string;
  blurb: string;
  items: LibraryItem[];
  /** The folder skills/agents are listed for (a session cwd when one is open). */
  cwd?: string;
  /** The scope folder a project install should write to (never a session worktree). */
  projectCwd?: string;
  /** Show "Import from Copilot" (off on the Copilot backend for skills, which uses them in place). */
  copilotImport?: boolean;
  onChanged: () => void | Promise<void>;
} = $props();

const base = $derived(kind === 'skill' ? '/api/skills' : '/api/agents');
let query = $state('');
// A settings link or a usage row names the skill or persona to show: filter to it, once.
const focusSection = $derived(kind === 'skill' ? 'skills' : 'agents');
$effect(() => {
  const focus = store.settingsFocus;
  if (!focus || focus.level !== 'app' || focus.section !== focusSection) return;
  query = focus.name ?? '';
  store.settingsFocus = null;
});
const filtering = $derived(query.trim() !== '');
const visible = $derived(filtering ? items.filter((item) => matches(query, item.name, item.id, item.description, item.source)) : items);
const copilotNote = $derived(store.copilotResources?.found ? `Read in place from ${store.copilotResources.home}. Edits change those files; Revert to original puts the file back.` : 'Listed by the Copilot CLI.');
const notes: Record<string, string> = {
  howlness: 'Ships with howlness. Edit one and it stays under Howlness, marked edited; Revert to original brings back the embedded version.',
  user: 'Installed or written by you.',
  project: 'From .github in the working folder. Edit it here or commit it with the repo.',
};
const noteOf = (id: string): string => notes[id] ?? (id === 'copilot:builtin' ? 'Built into the Copilot CLI: read only.' : copilotNote);
/** Every source that has resources, each counting what the filter keeps. */
const tabs = $derived(sourceTabs(items, visible));

let chosen = $state(loadSubtab(kind));
const activeId = $derived(activeTab(tabs, chosen, filtering));
const activeGroup = $derived.by(() => {
  const tab = tabs.find((entry) => entry.id === activeId);
  if (!tab) return null;
  const inTab = (item: LibraryItem): boolean => sourceOf(item).id === tab.id;
  return { id: tab.id, label: tab.label, note: noteOf(tab.id), items: visible.filter(inTab), total: items.filter(inTab).length };
});
/** The source most rows of the open group share: a row says where it is from only when it differs (a plugin among personal ones). */
const dominantSource = $derived.by(() => {
  const counts = new Map<string, number>();
  for (const item of activeGroup?.items ?? []) counts.set(item.source, (counts.get(item.source) ?? 0) + 1);
  return [...counts].sort((x, y) => y[1] - x[1])[0]?.[0] ?? '';
});
function pick(origin: string): void { chosen = origin; saveSubtab(kind, origin); }

const resourceKind = $derived(kind === 'skill' ? 'skill' as const : 'agent' as const);
/** What the UI calls this kind: an agent file is a persona in howlness. */
const noun = $derived(kind === 'skill' ? 'skill' : 'persona');

let editing = $state<LibraryItem | null>(null);
let content = $state('');
let loading = $state<string | null>(null);
let saving = $state(false);
let url = $state('');
let target = $state<'user' | 'project'>('user');
let installing = $state(false);
let uploading = $state(false);
let working = $state<string | null>(null);
let installOpen = $state(false);
/** The open file's edit state and whether it can be saved, as the engine last reported them. */
let editState = $state<ResourceEditState | undefined>(undefined);
let readOnly = $state(false);
/** The open item as currently listed (its badges change after a save or revert). */
const current = $derived(editing ? items.find((item) => item.id === editing!.id) ?? editing : null);

const fileUrl = (item: LibraryItem): string => `/api/edits/file?path=${encodeURIComponent(item.path ?? '')}`;

async function load(item: LibraryItem): Promise<void> {
  if (item.cli) {
    const data = await api.get<TrackedFileContent>(fileUrl(item));
    content = data.content;
    editState = data.edit;
    readOnly = data.readOnly;
  } else {
    const data = await api.get<AssetContent>(`${base}/${encodeURIComponent(item.id)}/content?cwd=${encodeURIComponent(cwd)}`);
    content = data.content;
    editState = data.edit;
    readOnly = false;
  }
}

async function open(item: LibraryItem): Promise<void> {
  if (editing?.id === item.id) { editing = null; return; }
  editing = item;
  loading = item.id;
  content = '';
  editState = undefined;
  readOnly = false;
  try {
    await load(item);
  } catch (error) {
    editing = null;
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    loading = null;
  }
}

function startNew(): void {
  if (kind === 'skill') {
    editState = undefined;
    readOnly = false;
    editing = { id: '', name: 'New skill', description: '', origin: 'user', source: 'Your library', path: null };
    content = '---\nname: new-skill\ndescription: What this skill does and when an agent should load it.\n---\n\n# New skill\n\nWrite the instructions here. Reference files in this folder with relative paths.\n';
  } else {
    editState = undefined;
    readOnly = false;
    editing = { id: '', name: 'New persona', description: '', origin: 'user', source: 'Your library', path: null };
    content = '---\nname: New persona\ndescription: What this persona is for and when to use it.\nmodel: \nthinking: medium\n---\n\nYou are a focused agent. Say what you do, the rules that matter, and how to report back.\n';
  }
}

async function save(): Promise<void> {
  if (!editing) return;
  saving = true;
  try {
    const body = {
      content,
      target: editing.origin === 'project' ? 'project' : 'user',
      cwd,
    };
    if (editing.cli) await api.put<TrackedFileContent>('/api/edits/file', { path: editing.path, content });
    else if (editing.id) await api.put<AssetContent>(`${base}/${encodeURIComponent(editing.id)}/content`, body);
    else await api.post<AssetContent>(base, body);
    store.toast('info', `${kind === 'skill' ? 'Skill' : 'Persona'} saved`);
    editing = null;
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    saving = false;
  }
}

/**
 * Back to the original (howlness's embedded version, or the Copilot file as it was before howlness changed it), or
 * forward to the edit that discarded. Neither asks first: each undoes the other. The editor stays open on the result.
 */
async function switchVersion(action: 'revert' | 'restore'): Promise<void> {
  const item = editing;
  if (!item) return;
  saving = true;
  try {
    if (item.cli) await api.post(`/api/edits/file/${action}`, { path: item.path });
    else await api.post(`${base}/${encodeURIComponent(item.id)}/${action}?cwd=${encodeURIComponent(cwd)}`, {});
    store.toast('info', action === 'revert' ? 'Original restored. Restore my edit brings your version back.' : 'Your edit is back');
    await onChanged();
    await load(item);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    saving = false;
  }
}

async function remove(): Promise<void> {
  if (!editing) return;
  if (editing.origin === 'builtin' || editing.cli) return;
  if (!(await confirmAction({ title: `Delete “${editing.name}”?`, body: `It is removed from ${editing.origin === 'project' ? 'the current session workspace' : 'your library'}. This cannot be undone.`, action: kind === 'skill' ? 'Delete skill' : 'Delete persona', tone: 'danger' }))) return;
  saving = true;
  try {
    await api.del(`${base}/${encodeURIComponent(editing.id)}?cwd=${encodeURIComponent(cwd)}`);
    store.toast('info', 'Deleted');
    editing = null;
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    saving = false;
  }
}

async function toggleItem(item: LibraryItem): Promise<void> {
  working = item.id;
  try {
    if (item.cli) await store.toggleCopilotCli('skill', [item.id], !!item.disabled);
    else await store.toggleResources({ kind: resourceKind, ids: [item.id], origin: item.origin, disabled: !item.disabled });
  } finally {
    working = null;
  }
}

async function togglePersistent(item: LibraryItem): Promise<void> {
  working = item.id;
  try {
    await store.setSkillsPersistent({ ids: [item.id], origin: item.origin, persistent: !item.persistent });
  } finally {
    working = null;
  }
}

/** Switch every item of the open tab: the Copilot CLI's rows in Copilot, the rest by origin. */
async function setAll(group: LibraryItem[], disabled: boolean): Promise<number | null> {
  const pending = group.filter((item) => !!item.disabled !== disabled && (item.origin !== 'builtin' || item.optIn));
  const cli = pending.filter((item) => item.cli).map((item) => item.id);
  let changed = 0;
  if (cli.length) changed += (await store.toggleCopilotCli('skill', cli, !disabled))?.changed.length ?? 0;
  for (const origin of new Set(pending.filter((item) => !item.cli).map((item) => item.origin))) {
    const ids = pending.filter((item) => !item.cli && item.origin === origin).map((item) => item.id);
    changed += (await store.toggleResources({ kind: resourceKind, ids, origin, disabled: disabled }))?.changed.length ?? 0;
  }
  return changed;
}

/** Edited from howlness, or a user copy of a howlness resource. */
const isEdited = (item: LibraryItem | null): boolean => !!item && (item.edit?.edited === true || (item.overridesBuiltin === true && item.edit === undefined));

async function removeItem(item: LibraryItem): Promise<void> {
  const where = item.origin === 'project' ? 'the current session workspace' : item.origin === 'copilot' ? 'the Copilot folder (the CLI loses it too)' : 'your library';
  if (!(await confirmAction({ title: `Delete “${item.name}”?`, body: `It is removed from ${where}. This cannot be undone.`, action: kind === 'skill' ? 'Delete skill' : 'Delete persona', tone: 'danger' }))) return;
  working = item.id;
  try {
    await api.del(`${base}/${encodeURIComponent(item.id)}?cwd=${encodeURIComponent(cwd)}`);
    store.toast('info', 'Deleted');
    if (editing?.id === item.id) editing = null;
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    working = null;
  }
}

async function install(overwrite = false): Promise<void> {
  const link = url.trim();
  if (!link) return;
  if (!link.startsWith('https://github.com/') && !link.startsWith('https://raw.githubusercontent.com/')) {
    store.toast('error', 'Paste a link that starts with https://github.com/ (or raw.githubusercontent.com for a raw file).');
    return;
  }
  installing = true;
  try {
    const result = await api.post<AssetInstallResult>(`${base}/install`, {
      url: link,
      target,
      cwd: target === 'project' ? (projectCwd || cwd) : '',
      overwrite,
    });
    url = '';
    store.toast('info', `${result.kind === 'skill' ? 'Skill' : 'Persona'} "${result.name}" installed${result.replaced ? ' (replaced)' : ''}`);
    editing = null;
    await onChanged();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!overwrite && /already exists/i.test(message) && await confirmAction({ title: 'Replace what is there?', body: message, action: 'Replace', icon: 'download' })) {
      await install(true);
      return;
    }
    store.toast('error', message);
  } finally {
    installing = false;
  }
}
</script>

{#snippet editor()}
{#if editing}
  <div class="library-editor">
    <header class="library-editor-head">
      <span><Icon name="file-code" size={13} /> {editing.name}</span>
      <span class="ws-faint small">{editing.path ?? (editing.id ? 'embedded' : 'new file')}</span>
    </header>
    <Textarea bind:value={content} spellcheck="false" aria-label={`${editing.name} source`} />
    <small class="ws-faint">
      {#if kind === 'agent'}
        Copilot <code>.agent.md</code> format: frontmatter <code>name</code>, <code>description</code>, <code>model</code>, <code>thinking</code>, <code>tools</code>, <code>skills</code>; the body is appended to the system prompt.
      {:else}
        <code>SKILL.md</code> format: <code>name</code> and <code>description</code> in the frontmatter, then the instructions. Supporting text files can sit next to it.
      {/if}
    </small>
    {#if editState?.upstreamUpdated}
      <div class="banner banner-warn small">
        <Icon name="triangle-alert" size={12} /> The plugin updated this file. Your edit was kept; Revert to original takes the plugin's new version.
      </div>
    {/if}
    <div class="library-editor-actions">
      {#if editState?.edited || isEdited(current)}
        <Button disabled={saving} onclick={() => switchVersion('revert')} title="Your edit is kept: Restore my edit brings it back until you save again.">
          <Icon name="undo" size={12} /> Revert to original
        </Button>
      {/if}
      {#if editState?.canRestore ?? current?.edit?.canRestore}
        <Button disabled={saving} onclick={() => switchVersion('restore')} title="Put back the edit Revert to original replaced.">
          <Icon name="redo" size={12} /> Restore my edit
        </Button>
      {/if}
      {#if editing.id && editing.origin !== 'builtin' && !editing.overridesBuiltin && !editing.cli}
        <Button variant="danger" quiet disabled={saving} onclick={remove}>
          <Icon name="trash" size={12} /> Delete
        </Button>
      {/if}
      <span class="grow"></span>
      <Button disabled={saving} onclick={() => (editing = null)}>{readOnly ? 'Close' : 'Cancel'}</Button>
      {#if !readOnly}
        <Button variant="primary" class={` ${saving ? 'is-busy' : ''}`} disabled={saving} onclick={save}>
          {#if saving}<Spinner size={13} />{:else}<Icon name="save" size={14} />{/if}
          Save
        </Button>
      {/if}
    </div>
    {#if readOnly}
      <small class="ws-faint">Read only: this file is not in your Copilot folder.</small>
    {:else if editing.origin === 'builtin'}
      <small class="ws-faint">Saving keeps your edit under Howlness; Revert to original brings back the embedded version.</small>
    {/if}
  </div>
{/if}
{/snippet}

<Card as="section" class="library" aria-label={title}>
  <header class="ws-group-head library-head">
    <span class="ws-group-name"><Icon name={kind === 'skill' ? 'blocks' : 'bot'} size={14} /> {title}</span>
    <SearchField bind:value={query} noun={`${noun}s`} shown={visible.length} total={items.length} />
    <span class="grow"></span>
    <IconButton quiet action="refresh" label={`Refresh the ${noun}s`} disabled={installing || saving} onclick={() => onChanged()} />
    <MenuButton size="md" variant="primary" icon="plus" text="Add" label={`Add a ${noun}`} disabled={saving} busy={installing}>
      <MenuItem onclick={startNew}><Icon name="file-code" size={14} />Write a new {noun}</MenuItem>
      <MenuItem action="upload" onclick={() => (uploading = true)}>Upload files…</MenuItem>
      <MenuItem icon="github" onclick={() => (installOpen = true)} title={`A link to a ${kind === 'skill' ? 'SKILL.md file or a skill folder' : '.agent.md file'} on github.com`}>Install from GitHub…</MenuItem>
      {#if copilotImport}<CopilotImport kind={kind === 'skill' ? 'skills' : 'agents'} {noun} onChanged={() => onChanged()} />{/if}
    </MenuButton>
  </header>
  <p class="ws-faint small library-blurb" title={blurb}>{blurb}</p>
  {#if kind === 'skill'}<HowItWorks id="persistent-skills">{PERSISTENT_HELP}</HowItWorks>{/if}

  {#if uploading}
    <BulkUpload {kind} {cwd} {projectCwd} onDone={() => onChanged()} onCancel={() => (uploading = false)} />
  {/if}

  {#if installOpen}
    <div class="library-install">
      <Input bind:value={url} placeholder={kind === 'skill' ? 'https://github.com/owner/repo/blob/main/.github/skills/my-skill/SKILL.md' : 'https://github.com/owner/repo/blob/main/.github/agents/reviewer.agent.md'} spellcheck="false" aria-label={`Install ${noun} from GitHub`} />
      <Select options={[{ value: 'user', label: 'Your library' }, { value: 'project', label: 'Current Session Workspace', disabled: !projectCwd && !cwd }]} value={target} onchange={(next) => { target = next as typeof target; }} ariaLabel="Install into" />
      <Button disabled={installing} onclick={() => (installOpen = false)}>Cancel</Button>
      <Button variant="primary" class={` ${installing ? 'is-busy' : ''}`} disabled={installing || !url.trim()} onclick={() => install()}>
        {#if installing}<Spinner size={12} />{:else}<Icon name="download" size={13} />{/if}
        {installing ? 'Installing…' : 'Install'}
      </Button>
    </div>
  {/if}

  <ResourceTabs {tabs} active={activeId} {filtering} label={`${title} source`} onpick={pick} />

  {#if !editing?.id && editing}{@render editor()}{/if}

  {#if activeGroup}
    {@const group = activeGroup}
    <GroupBar
      kind={resourceKind}
      origin={group.items[0]?.origin ?? 'user'}
      onSetAll={(disabled) => setAll(group.items, disabled)}
      label={group.label}
      note={group.note}
      total={group.items.length}
      off={group.items.filter((entry) => entry.disabled).length}
      filtered={filtering}
      locked={group.items.every((entry) => entry.origin === 'builtin' && !entry.optIn)} />
    <div class="rg">
      {#each group.items as item (`${item.cli ? 'cli' : item.origin}:${item.id}`)}
        <ResourceItem name={item.name} desc={item.description || 'No description'} title={item.path ?? 'Embedded in howlness'} off={item.disabled} selected={editing?.id === item.id} onopen={() => open(item)}>
          {#snippet badges()}
            {#if isEdited(item)}<span class="ri-badge edited" title="Changed from its original. Open it to revert.">edited</span>{/if}
            {#if item.edit?.upstreamUpdated}<span class="ri-badge warn" title="The plugin updated this file; your edit was kept">plugin updated</span>{/if}
            {#if item.source && item.source !== dominantSource}<span class="ri-badge">{item.source}</span>{/if}
          {/snippet}
          {#snippet actions()}
            {#if loading === item.id}<Spinner size={12} />{/if}
            {#if kind === 'skill' && (!item.cli || item.persistable)}
              <IconButton bare icon="pin" label={persistentTip(item.name, !!item.persistent, 'everywhere')} active={item.persistent} pressed={!!item.persistent}
                busy={working === item.id} data-testid={`persistent-${item.id}`} onclick={() => togglePersistent(item)} />
            {/if}
            {#if !item.cli}
              <ResourceActions resource={{ kind: resourceKind, name: item.id, cwd }} folder={item.path !== null}>
                {#if item.origin !== 'builtin' && !item.overridesBuiltin}
                  <MenuItem action="delete" disabled={working === item.id} onclick={() => removeItem(item)}>Delete…</MenuItem>
                {/if}
              </ResourceActions>
            {/if}
            {#if item.origin !== 'builtin' || item.optIn}
              <Switch checked={!item.disabled} label={item.name} busy={working === item.id} title={item.disabled ? 'Off: sessions are not offered it' : 'On: sessions can use it'} onchange={() => toggleItem(item)} />
            {:else}
              <span class="ws-faint small" data-tip="Part of howlness: always on, cannot be removed"><Icon name="lock" size={11} /></span>
            {/if}
          {/snippet}
        </ResourceItem>
        {#if editing?.id === item.id}<div class="rs-span">{@render editor()}</div>{/if}
      {/each}
    </div>
    {#if filtering && group.items.length === 0}<EmptyState line>Nothing here matches “{query.trim()}”.</EmptyState>{/if}
  {/if}

  {#if items.length === 0}
    <EmptyState icon={kind === 'skill' ? 'blocks' : 'bot'} title={`No ${noun}s yet`}>Write one, upload a file, or install one from GitHub with Add.</EmptyState>
  {:else if filtering && visible.length === 0}
    <EmptyState line>No {noun} matches “{query.trim()}”.</EmptyState>
  {/if}
</Card>

<style>
  :global(.library) { display: grid; gap: 5px; }
  .library-head { gap: 5px; }
  .library-head .grow { flex: 1; }
  .library-blurb { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .library-install { display: flex; gap: 5px; align-items: center; flex-wrap: wrap; }
  .library-install :global(input) { flex: 1; min-width: 260px; }
  .library-editor { display: grid; gap: 6px; border: 1px solid var(--border-strong); padding: 8px; }
  .library-editor-head { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; font: var(--type-hint) var(--sans); }
  .library-editor :global(textarea) { min-height: 260px; font: var(--type-code) var(--mono); }
  .library-editor-actions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
</style>
