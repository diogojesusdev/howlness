<script lang="ts">
import type { AssetContent, AssetInstallResult, AssetOrigin } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

export interface LibraryItem {
  /** Skill name or agent id. */
  id: string;
  name: string;
  description: string;
  origin: AssetOrigin;
  source: string;
  path: string | null;
  overridesBuiltin?: boolean;
}

let {
  kind,
  title,
  blurb,
  items,
  cwd = '',
  projectCwd = '',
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
  onChanged: () => void | Promise<void>;
} = $props();

const base = $derived(kind === 'skill' ? '/api/skills' : '/api/agents');
const groups = $derived([
  { origin: 'project' as const, label: 'This folder', note: 'From .github in the working folder. Edit it here or commit it with the repo.' },
  { origin: 'user' as const, label: 'Your library', note: 'Installed or written by you, plus the skills Copilot and PI already keep in ~/.agents/skills and ~/.copilot/skills.' },
  { origin: 'builtin' as const, label: 'Howlness', note: 'Ships with howlness. Editing one keeps your copy; revert restores the embedded version.' },
].map((group) => ({ ...group, items: items.filter((item) => item.origin === group.origin) })).filter((group) => group.items.length > 0));

let editing = $state<LibraryItem | null>(null);
let content = $state('');
let loading = $state<string | null>(null);
let saving = $state(false);
let url = $state('');
let target = $state<'user' | 'project'>('user');
let installing = $state(false);

function originLabel(origin: AssetOrigin, overridesBuiltin?: boolean): string {
  if (origin === 'builtin') return 'howlness';
  if (origin === 'project') return 'this folder';
  return overridesBuiltin ? 'your copy of howlness' : 'your library';
}

async function open(item: LibraryItem): Promise<void> {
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
  if (!window.confirm(`Delete "${editing.name}" from ${editing.origin === 'project' ? 'this folder' : 'your library'}?`)) return;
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

<section class="ws-group library" aria-label={title}>
  <header class="ws-group-head">
    <span class="ws-group-name"><Icon name={kind === 'skill' ? 'sparkles' : 'bot'} size={14} /> {title}</span>
    <span class="ws-count">{items.length}</span>
    <button type="button" class="ws-btn-small" disabled={installing || saving} onclick={() => onChanged()}>
      <Icon name="rotate-cw" size={12} /> Refresh
    </button>
    <button type="button" class="ws-btn-new" disabled={installing || saving} onclick={startNew}>
      <Icon name="plus" size={13} /> New
    </button>
  </header>
  <p class="ws-faint small library-blurb">{blurb}</p>

  <div class="library-install">
    <input bind:value={url} placeholder={kind === 'skill' ? 'https://github.com/owner/repo/blob/main/.github/skills/my-skill/SKILL.md' : 'https://github.com/owner/repo/blob/main/.github/agents/reviewer.agent.md'} spellcheck="false" aria-label={`Install ${kind} from GitHub`} />
    <select bind:value={target} aria-label="Install into">
      <option value="user">Your library</option>
      <option value="project" disabled={!projectCwd && !cwd}>This folder</option>
    </select>
    <button type="button" class="ws-btn-send" class:is-busy={installing} disabled={installing || !url.trim()} onclick={() => install()}>
      {#if installing}<Spinner size={12} />{:else}<Icon name="arrow-down" size={13} />{/if}
      {installing ? 'Installing…' : 'Install'}
    </button>
  </div>
  <small class="ws-faint">A GitHub link to a <code>{kind === 'skill' ? 'SKILL.md' : '.agent.md'}</code> file{kind === 'skill' ? ' or a skill folder' : ''}. Only github.com is accepted.</small>

  {#each groups as group (group.origin)}
    <div class="library-group">
      <div class="library-group-head">
        <span class="library-group-name">{group.label}</span>
        <span class="ws-faint small">{group.note}</span>
      </div>
      <div class="library-items">
        {#each group.items as item (item.id)}
          <button type="button" class="library-item" class:on={editing?.id === item.id} onclick={() => open(item)}>
            <span class="library-item-main">
              <span class="library-item-name">
                {item.name}
                {#if item.overridesBuiltin}<span class="origin-badge edited">howlness · edited</span>{:else}<span class="origin-badge">{item.source || originLabel(item.origin)}</span>{/if}
              </span>
              <span class="library-item-desc">{item.description || 'No description'}</span>
              <span class="library-item-path" title={item.path ?? undefined}>{item.path ?? 'embedded'}</span>
            </span>
            {#if loading === item.id}<Spinner size={12} />{:else}<Icon name="chevron-right" size={13} />{/if}
          </button>
        {/each}
      </div>
    </div>
  {/each}

  {#if items.length === 0}
    <p class="ws-faint small">Nothing here yet. Install one from a GitHub link above.</p>
  {/if}

  {#if editing}
    <div class="library-editor">
      <header class="library-editor-head">
        <span><Icon name="file-code" size={13} /> {editing.name}</span>
        <span class="ws-faint small">{editing.path ?? (editing.id ? 'embedded' : 'new file')}</span>
      </header>
      <textarea bind:value={content} spellcheck="false" aria-label={`${editing.name} source`}></textarea>
      <small class="ws-faint">
        {#if kind === 'agent'}
          Copilot <code>.agent.md</code> format: frontmatter <code>name</code>, <code>description</code>, <code>model</code>, <code>thinking</code>, <code>tools</code>, <code>skills</code>; the body is appended to the system prompt.
        {:else}
          <code>SKILL.md</code> format: <code>name</code> and <code>description</code> in the frontmatter, then the instructions. Supporting text files can sit next to it.
        {/if}
      </small>
      <div class="library-editor-actions">
        <button type="button" class="ws-btn-send" class:is-busy={saving} disabled={saving} onclick={save}>
          {#if saving}<Spinner size={13} />{:else}<Icon name="save" size={14} />{/if}
          Save {editing.origin === 'builtin' ? 'my copy' : ''}
        </button>
        <button type="button" class="ws-btn-small" disabled={saving} onclick={() => (editing = null)}>Cancel</button>
        {#if editing.overridesBuiltin}
          <button type="button" class="ws-btn-small" disabled={saving} onclick={revert}>
            <Icon name="undo" size={12} /> Revert to howlness version
          </button>
        {:else if editing.origin !== 'builtin' && editing.id}
          <button type="button" class="ws-btn-small ws-btn-danger" disabled={saving} onclick={remove}>
            <Icon name="trash" size={12} /> Delete
          </button>
        {/if}
      </div>
      {#if editing.origin === 'builtin'}
        <small class="ws-faint">Saving writes your copy to your library; the embedded version stays untouched.</small>
      {/if}
    </div>
  {/if}
</section>

<style>
  .library { display: grid; gap: 8px; }
  .library-blurb { margin: 0; }
  .library-install { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .library-install input { flex: 1; min-width: 260px; }
  .library-install select { width: auto; }
  .library-group { margin-top: 6px; display: grid; gap: 4px; }
  .library-group-head { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
  .library-group-name { font: 11px var(--mono); text-transform: uppercase; letter-spacing: .06em; color: var(--accent); }
  .library-items { display: grid; gap: 4px; }
  .library-item { display: flex; justify-content: space-between; align-items: center; gap: 10px; width: 100%; text-align: left; padding: 7px 9px; background: var(--panel); border: 1px solid var(--border); color: var(--text); cursor: pointer; }
  .library-item:hover, .library-item.on { border-color: var(--primary); background: #2a2413; }
  .library-item-main { display: grid; gap: 2px; min-width: 0; }
  .library-item-name { display: flex; gap: 7px; align-items: baseline; font-weight: 600; }
  .library-item-desc { color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 720px; }
  .library-item-path { color: var(--muted); font: 10px var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 720px; }
  .origin-badge { font: 9px var(--mono); text-transform: uppercase; letter-spacing: .05em; color: var(--muted); border: 1px solid var(--border-strong); padding: 1px 5px; }
  .origin-badge.edited { color: #edd9b7; border-color: rgba(217, 164, 65, 0.7); }
  .library-editor { display: grid; gap: 8px; border: 1px solid var(--border-strong); padding: 9px; margin-top: 6px; }
  .library-editor-head { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; font: 12px var(--mono); }
  .library-editor textarea { min-height: 260px; font: 12px var(--mono); }
  .library-editor-actions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
</style>
