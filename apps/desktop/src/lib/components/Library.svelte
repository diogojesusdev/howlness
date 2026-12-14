<script lang="ts">
import Input from '../ui/Input.svelte';
import Textarea from '../ui/Textarea.svelte';
import Chip from '../ui/Chip.svelte';
import Tab from '../ui/Tab.svelte';
import Select from '../ui/Select.svelte';
import Card from '../ui/Card.svelte';
import Button from '../ui/Button.svelte';
import type { AssetContent, AssetInstallResult, AssetOrigin } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import BulkUpload from './BulkUpload.svelte';
import GroupBar from './GroupBar.svelte';
import Icon from './Icon.svelte';
import ResourceActions from './ResourceActions.svelte';
import Spinner from './Spinner.svelte';
import CopilotImport from './CopilotImport.svelte';
import ResourceFilter from './ResourceFilter.svelte';
import ResourceItem from './ResourceItem.svelte';
import ResourceTabs from './ResourceTabs.svelte';
import IconButton from '../ui/IconButton.svelte';
import { activeTab, matches } from '../resourceFilter';
import { loadSubtab, saveSubtab } from '../subtab-store';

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
const filtering = $derived(query.trim() !== '');
const visible = $derived(filtering ? items.filter((item) => matches(query, item.name, item.id, item.description, item.source)) : items);
const defs = $derived([
  { origin: 'project' as const, label: 'Current Session Workspace', note: 'From .github in the working folder. Edit it here or commit it with the repo.' },
  { origin: 'user' as const, label: 'Your library', note: kind === 'skill' ? 'Installed or written by you, plus the skills already in ~/.agents/skills.' : 'Installed or written by you.' },
  { origin: 'copilot' as const, label: 'Copilot', note: store.copilotResources?.found ? `Read in place from ${store.copilotResources.home}. Switching off never touches those files; Remove deletes them.` : 'The GitHub Copilot CLI folder was not found on this machine.' },
  { origin: 'builtin' as const, label: 'Howlness', note: 'Ships with howlness and is always on, except the CLI skills (kubernetes, aws, github), which start off. Editing one keeps your copy; revert restores the embedded version.' },
]);
/** Every source that has resources, each counting what the filter keeps. */
const tabs = $derived(defs
  .filter((def) => items.some((item) => item.origin === def.origin))
  .map((def) => ({ id: def.origin as string, label: def.label, count: visible.filter((item) => item.origin === def.origin).length })));

let chosen = $state(loadSubtab(kind));
const activeId = $derived(activeTab(tabs, chosen, filtering));
const activeGroup = $derived.by(() => {
  const def = defs.find((entry) => entry.origin === activeId);
  return def ? { ...def, items: visible.filter((item) => item.origin === def.origin), total: items.filter((item) => item.origin === def.origin).length } : null;
});
/** The source most rows of the open group share: a row says where it is from only when it differs (a plugin among personal ones). */
const dominantSource = $derived.by(() => {
  const counts = new Map<string, number>();
  for (const item of activeGroup?.items ?? []) counts.set(item.source, (counts.get(item.source) ?? 0) + 1);
  return [...counts].sort((x, y) => y[1] - x[1])[0]?.[0] ?? '';
});
function pick(origin: string): void { chosen = origin; saveSubtab(kind, origin); }

const resourceKind = $derived(kind === 'skill' ? 'skill' as const : 'agent' as const);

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

async function open(item: LibraryItem): Promise<void> {
  if (editing?.id === item.id) { editing = null; return; }
  editing = item;
  loading = item.id;
  content = '';
  try {
    const data = await api.get<AssetContent>(`${base}/${encodeURIComponent(item.id)}/content?cwd=${encodeURIComponent(cwd)}`);
    content = data.content;
  } catch (error) {
    editing = null;
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    loading = null;
  }
}

function startNew(): void {
  if (kind === 'skill') {
    editing = { id: '', name: 'New skill', description: '', origin: 'user', source: 'Your library', path: null };
    content = '---\nname: new-skill\ndescription: What this skill does and when an agent should load it.\n---\n\n# New skill\n\nWrite the instructions here. Reference files in this folder with relative paths.\n';
  } else {
    editing = { id: '', name: 'New agent', description: '', origin: 'user', source: 'Your library', path: null };
    content = '---\nname: New agent\ndescription: What this agent is for and when to use it.\nmodel: \nthinking: medium\n---\n\nYou are a focused agent. Say what you do, the rules that matter, and how to report back.\n';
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
    if (editing.id) await api.put<AssetContent>(`${base}/${encodeURIComponent(editing.id)}/content`, body);
    else await api.post<AssetContent>(base, body);
    store.toast('info', `${kind === 'skill' ? 'Skill' : 'Agent'} saved`);
    editing = null;
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    saving = false;
  }
}

async function revert(): Promise<void> {
  if (!editing) return;
  if (!window.confirm(`Discard your copy and use howlness's version of "${editing.name}" again?`)) return;
  saving = true;
  try {
    await api.post(`${base}/${encodeURIComponent(editing.id)}/revert`, {});
    store.toast('info', 'Howlness version restored');
    editing = null;
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    saving = false;
  }
}

async function remove(): Promise<void> {
  if (!editing) return;
  if (editing.origin === 'builtin') return;
  if (!window.confirm(`Delete "${editing.name}" from ${editing.origin === 'project' ? 'the current session workspace' : 'your library'}?`)) return;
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
    await store.toggleResources({ kind: resourceKind, ids: [item.id], origin: item.origin, disabled: !item.disabled });
  } finally {
    working = null;
  }
}

async function removeItem(item: LibraryItem): Promise<void> {
  const where = item.origin === 'project' ? 'the current session workspace' : item.origin === 'copilot' ? 'the Copilot folder (the CLI loses it too)' : 'your library';
  if (!window.confirm(`Delete "${item.name}" from ${where}? This cannot be undone.`)) return;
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
    store.toast('info', `${result.kind === 'skill' ? 'Skill' : 'Agent'} "${result.name}" installed${result.replaced ? ' (replaced)' : ''}`);
    editing = null;
    await onChanged();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!overwrite && /already exists/i.test(message) && window.confirm(`${message}\n\nReplace it?`)) {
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
    <div class="library-editor-actions">
      <Button variant="send" class={` ${saving ? 'is-busy' : ''}`} disabled={saving} onclick={save}>
        {#if saving}<Spinner size={13} />{:else}<Icon name="save" size={14} />{/if}
        Save {editing.origin === 'builtin' ? 'my copy' : ''}
      </Button>
      <Button disabled={saving} onclick={() => (editing = null)}>Cancel</Button>
      {#if editing.overridesBuiltin}
        <Button disabled={saving} onclick={revert}>
          <Icon name="undo" size={12} /> Revert to howlness version
        </Button>
      {:else if editing.origin !== 'builtin' && editing.id}
        <Button variant="danger" size="md" disabled={saving} onclick={remove}>
          <Icon name="trash" size={12} /> Delete
        </Button>
      {/if}
    </div>
    {#if editing.origin === 'builtin'}
      <small class="ws-faint">Saving writes your copy to your library; the embedded version stays untouched.</small>
    {/if}
  </div>
{/if}
{/snippet}

<Card as="section" class="library" aria-label={title}>
  <header class="ws-group-head library-head">
    <span class="ws-group-name"><Icon name={kind === 'skill' ? 'sparkles' : 'bot'} size={14} /> {title}</span>
    <Chip variant="count">{filtering ? `${visible.length}/${items.length}` : items.length}</Chip>
    <ResourceFilter bind:value={query} noun={`${kind}s`} />
    <span class="grow"></span>
    {#if copilotImport}<CopilotImport kind={kind === 'skill' ? 'skills' : 'agents'} noun={kind} onChanged={() => onChanged()} />{/if}
    <IconButton icon="rotate-cw" label={`Read the ${kind}s again`} disabled={installing || saving} onclick={() => onChanged()} />
    <Button disabled={installing || saving} pressed={installOpen} onclick={() => (installOpen = !installOpen)} title={`A GitHub link to a ${kind === 'skill' ? 'SKILL.md file or a skill folder' : '.agent.md file'}. Only github.com is accepted.`}>
      <Icon name="arrow-down" size={12} /> Install
    </Button>
    <Button disabled={installing || saving} pressed={uploading} onclick={() => (uploading = !uploading)}>
      <Icon name="upload" size={12} /> Upload
    </Button>
    <Button variant="primary" disabled={installing || saving} onclick={startNew}>
      <Icon name="plus" size={13} /> New
    </Button>
  </header>
  <p class="ws-faint small library-blurb" title={blurb}>{blurb}</p>

  {#if uploading}
    <BulkUpload {kind} {cwd} {projectCwd} onDone={() => onChanged()} onCancel={() => (uploading = false)} />
  {/if}

  {#if installOpen}
    <div class="library-install">
      <Input bind:value={url} placeholder={kind === 'skill' ? 'https://github.com/owner/repo/blob/main/.github/skills/my-skill/SKILL.md' : 'https://github.com/owner/repo/blob/main/.github/agents/reviewer.agent.md'} spellcheck="false" aria-label={`Install ${kind} from GitHub`} />
      <Select options={[{ value: 'user', label: 'Your library' }, { value: 'project', label: 'Current Session Workspace', disabled: !projectCwd && !cwd }]} value={target} onchange={(next) => { target = next as typeof target; }} ariaLabel="Install into" />
      <Button variant="send" class={` ${installing ? 'is-busy' : ''}`} disabled={installing || !url.trim()} onclick={() => install()}>
        {#if installing}<Spinner size={12} />{:else}<Icon name="arrow-down" size={13} />{/if}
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
      origin={group.origin}
      label={group.label}
      note={group.note}
      total={group.items.length}
      off={group.items.filter((entry) => entry.disabled).length}
      filtered={filtering}
      locked={group.origin === 'builtin' && !group.items.some((entry) => entry.optIn)} />
    <div class="rg">
      {#each group.items as item (item.id)}
        <ResourceItem name={item.name} desc={item.description || 'No description'} title={item.path ?? 'Embedded in howlness'} off={item.disabled} selected={editing?.id === item.id} onopen={() => open(item)}>
          {#snippet badges()}
            {#if item.disabled}<span class="ri-badge warn">off</span>{/if}
            {#if item.overridesBuiltin}<span class="ri-badge edited">howlness · edited</span>{:else if item.source && item.source !== dominantSource}<span class="ri-badge">{item.source}</span>{/if}
          {/snippet}
          {#snippet actions()}
            {#if loading === item.id || working === item.id}<Spinner size={12} />{/if}
            <ResourceActions resource={{ kind: resourceKind, name: item.id, cwd }} folder={item.path !== null} />
            {#if item.origin !== 'builtin' || item.optIn}
              <Button size="sm" disabled={working === item.id} title={item.disabled ? 'Switch on' : 'Switch off without deleting'} pressed={!item.disabled} onclick={() => toggleItem(item)}>
                <Icon name={item.disabled ? 'circle-slash' : 'check'} size={12} /> {item.disabled ? 'Off' : 'On'}
              </Button>
            {/if}
            {#if item.origin !== 'builtin'}
              <IconButton icon="trash" label={`Delete ${item.name}`} disabled={working === item.id} onclick={() => removeItem(item)} />
            {:else if !item.optIn}
              <span class="ws-faint small" title="Howlness's own: always on, cannot be removed"><Icon name="lock" size={11} /></span>
            {/if}
          {/snippet}
        </ResourceItem>
        {#if editing?.id === item.id}<div class="rs-span">{@render editor()}</div>{/if}
      {/each}
    </div>
    {#if filtering && group.items.length === 0}<p class="ws-faint small">Nothing here matches “{query.trim()}”.</p>{/if}
  {/if}

  {#if items.length === 0}
    <p class="ws-faint small">Nothing here yet. Install one from a GitHub link above.</p>
  {:else if filtering && visible.length === 0}
    <p class="ws-faint small">No {kind} matches “{query.trim()}”.</p>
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
  .library-editor-head { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; font: 12px var(--mono); }
  .library-editor :global(textarea) { min-height: 260px; font: 12px var(--mono); }
  .library-editor-actions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
</style>
