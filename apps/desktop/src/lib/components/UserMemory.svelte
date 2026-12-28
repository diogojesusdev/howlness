<script lang="ts">
import { keyHint } from '../platform';
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
import { confirmAction } from '../ui/confirm.svelte';
import Switch from '../ui/Switch.svelte';
import type { GlossaryEntry, UserMemoryLimits, UserMemoryState, UserNote, UserNoteKind } from '@howlness/protocol';
import Button from '../ui/Button.svelte';
import Card from '../ui/Card.svelte';
import Chip from '../ui/Chip.svelte';
import Field from '../ui/Field.svelte';
import IconButton from '../ui/IconButton.svelte';
import Input from '../ui/Input.svelte';
import Select from '../ui/Select.svelte';
import Textarea from '../ui/Textarea.svelte';
import { fmtTime } from '../format';
import { store } from '../store.svelte';
import {
  addUserNote, clearUserMemory, deleteGlossaryEntry, deleteUserNote, fetchUserMemory, onUserMemoryChanged, parseAliases,
  setGlossaryEntry, updateGlossaryEntry, updateUserNote,
} from '../userMemory';
import { filterGlossary, filterNotes } from '../memoryFind';
import Icon from './Icon.svelte';
import MemoryFind from './MemoryFind.svelte';

/**
 * Settings > You: what every agent knows about the user, in every folder. The glossary is a table of terms the user
 * means something specific by; the notes are preferences, writing style and background. Agents add and rewrite both
 * with their own tools but never delete; the user edits and deletes here, and sets the global limits.
 */

const KIND_LABEL: Record<UserNoteKind, string> = { preference: 'Preference', style: 'Writing style', background: 'Background' };
const LIMIT_FIELDS: Array<{ key: keyof UserMemoryLimits; label: string; hint: string }> = [
  { key: 'maxNotes', label: 'Notes', hint: 'How many notes it can hold' },
  { key: 'maxNoteText', label: 'Characters per note', hint: 'The longest a note may be' },
  { key: 'maxGlossary', label: 'Glossary terms', hint: 'How many terms it can hold' },
  { key: 'maxMeaningText', label: 'Characters per meaning', hint: 'The longest a term\'s meaning may be' },
  { key: 'maxInjectedChars', label: 'Shown to each session', hint: 'Characters of notes and glossary every session is shown; the oldest entries are left out beyond it' },
];
/** An agent write this recent is flagged, so the user notices what was learned lately. */
const NEW_MS = 3 * 24 * 3600 * 1000;

let memory = $state<UserMemoryState | null>(null);
let error = $state<string | null>(null);
let busy = $state(false);
/** What the find field holds, and the page it filters: Ctrl+F opens it only while this tab is on screen. */
let query = $state('');
let pageRoot = $state<HTMLElement>();
/** Only the newest load may write the state. */
let loadSeq = 0;

// Glossary
let termDraft = $state('');
let meaningDraft = $state('');
let aliasesDraft = $state('');
let editingTerm = $state<string | null>(null);
let editTerm = $state('');
let editMeaning = $state('');
let editAliases = $state('');

// Notes
let noteText = $state('');
let noteKind = $state<UserNoteKind>('preference');
let editingNote = $state<string | null>(null);
let noteEdit = $state('');

// Limits: the text being typed, by limit, until it is committed
let limitDraft = $state<Partial<Record<keyof UserMemoryLimits, string>>>({});

const total = $derived((memory?.notes.length ?? 0) + (memory?.glossary.length ?? 0));
/** The find keeps the notes and the terms it matches, in each list's own order: one query narrows both sections. */
const foundNotes = $derived(filterNotes(memory?.notes ?? [], query));
const foundTerms = $derived(filterGlossary(memory?.glossary ?? [], query));
const budget = $derived(memory ? Math.min(100, Math.round((memory.injectedChars / memory.limits.maxInjectedChars) * 100)) : 0);
const customised = $derived(!!memory && (Object.keys(memory.defaults) as Array<keyof UserMemoryLimits>).some((key) => memory!.limits[key] !== memory!.defaults[key]));
const isNew = (item: { by: 'agent' | 'user'; updatedAt: string }) => item.by === 'agent' && Date.now() - Date.parse(item.updatedAt) < NEW_MS;

async function load(): Promise<void> {
  const seq = ++loadSeq;
  try {
    const next = await fetchUserMemory();
    if (seq !== loadSeq) return;
    memory = next;
    error = null;
  } catch (failure) {
    if (seq === loadSeq) error = failure instanceof Error ? failure.message : String(failure);
  }
}

$effect(() => {
  void load();
  // A session that saves a note or a term publishes user_memory.changed.
  return onUserMemoryChanged(() => void load());
});

async function act(run: () => Promise<UserMemoryState>): Promise<boolean> {
  busy = true;
  try {
    memory = await run();
    error = null;
    return true;
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure);
    return false;
  } finally {
    busy = false;
  }
}

/** A change to `settings.userMemory` (a limit, the agent-writes switch): saved, then the state is read again. */
async function saveSetting(patch: Record<string, unknown>): Promise<void> {
  busy = true;
  try {
    await store.saveSettings({ userMemory: patch } as never);
    await load();
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure);
  } finally {
    busy = false;
  }
}

// ---------- glossary ----------

async function addTerm(): Promise<void> {
  const ok = await act(() => setGlossaryEntry({ term: termDraft, meaning: meaningDraft, aliases: parseAliases(aliasesDraft) }));
  if (!ok) return;
  termDraft = '';
  meaningDraft = '';
  aliasesDraft = '';
}

function editEntry(entry: GlossaryEntry): void {
  editingTerm = entry.term;
  editTerm = entry.term;
  editMeaning = entry.meaning;
  editAliases = entry.aliases.join(', ');
}

async function saveEntry(entry: GlossaryEntry): Promise<void> {
  const patch = { term: editTerm.trim(), meaning: editMeaning.trim(), aliases: parseAliases(editAliases) };
  if (await act(() => updateGlossaryEntry(entry.term, patch))) editingTerm = null;
}

// ---------- notes ----------

async function addNote(): Promise<void> {
  if (await act(() => addUserNote(noteText, noteKind))) noteText = '';
}

function editNote(note: UserNote): void {
  editingNote = note.id;
  noteEdit = note.text;
}

async function saveNote(note: UserNote): Promise<void> {
  const next = noteEdit.trim();
  if (next && next !== note.text && !(await act(() => updateUserNote(note.id, { text: next })))) return;
  editingNote = null;
}

// ---------- limits ----------

async function commitLimit(key: keyof UserMemoryLimits): Promise<void> {
  const raw = limitDraft[key];
  delete limitDraft[key];
  if (raw === undefined || !memory) return;
  const value = Math.floor(Number(raw));
  if (!Number.isFinite(value) || value === memory.limits[key]) return;
  const [min, max] = memory.ranges[key];
  await saveSetting({ [key]: Math.min(max, Math.max(min, value)) });
}

const resetLimits = () => saveSetting(Object.fromEntries(Object.keys(memory?.defaults ?? {}).map((key) => [key, null])));

async function clearAll(): Promise<void> {
  if (!(await confirmAction({ title: 'Delete everything remembered about you?', body: 'Every note and glossary term is removed for good. Sessions stop seeing them at their next start.', action: 'Delete all', tone: 'danger' }))) return;
  await act(() => clearUserMemory());
}
</script>

<div class="you-page" bind:this={pageRoot}>
  {#if memory && total > 0}
    <div class="you-find">
      <MemoryFind bind:query shown={foundNotes.length + foundTerms.length} total={total} root={pageRoot} noun="notes and terms" />
    </div>
  {/if}
  <Card as="section" aria-label="What agents know about you" icon="memory" title="What agents know about you">
    {#snippet actions()}
      {#if memory}
        <Chip tone={budget >= 90 ? 'warn' : ''} title="Characters of notes and glossary the next session is shown, of the most it may be shown">
          shown to sessions: {memory.injectedChars}/{memory.limits.maxInjectedChars}
        </Chip>
      {/if}
      {#if total > 0}
        <Button size="sm" variant="danger" quiet action="delete" disabled={busy} title="Delete every note and glossary term" onclick={() => void clearAll()}>Delete all</Button>
      {/if}
    {/snippet}
    <p class="ws-faint small you-intro">
      Every session, in every repo and folder, is shown this when it starts, ahead of the folder's own memory. Agents add and rewrite entries with
      <code>user_memory_save</code>, <code>user_memory_update</code> and <code>glossary_set</code>, but they cannot delete: that is yours.
      They also pick up how you like to be written to from your corrections and reactions, without saying so in the chat; it all shows up here.
      A repo's own instruction files outrank it. It is sent to the model provider like any other prompt text, so keep secrets out.
    </p>
    {#if error}<div class="you-error small" role="alert">{error}</div>{/if}
    {#if !memory}
      <Loading what="your memory" />
    {:else}
      <div class="you-switch">
        <Switch checked={memory.agentWrites} label="Let agents add and rewrite entries" text="Let agents add and rewrite entries" disabled={busy} onchange={(next) => void saveSetting({ agentWrites: next })} />
        <span class="ws-faint small">{memory.agentWrites ? 'They save what you tell them, as you work.' : 'Off: they only read it. You can still edit everything here.'}</span>
      </div>
    {/if}
  </Card>

  {#if memory}
    <Card as="section" aria-label="Glossary" icon="quote" title="Glossary">
      {#snippet actions()}
        {#if query.trim()}
          <Chip variant="count" title="Terms the find keeps">{foundTerms.length} of {memory!.glossary.length}</Chip>
        {:else}
          <Chip variant="count" tone={memory!.glossary.length >= memory!.limits.maxGlossary ? 'warn' : ''}>{memory!.glossary.length}/{memory!.limits.maxGlossary}</Chip>
        {/if}
      {/snippet}
      <p class="ws-faint small">Words you use with a meaning an agent would not guess. One entry per term; an alias counts as the same term.</p>
      {#if foundTerms.length}
        <ul class="you-list" aria-label="Glossary terms">
          {#each foundTerms as entry (entry.term)}
            <li class="you-row">
              {#if editingTerm === entry.term}
                <div class="you-edit">
                  <div class="you-edit-line">
                    <Input class="you-term" aria-label="Term" maxlength={60} bind:value={editTerm} />
                    <Input class="you-aliases" aria-label="Aliases, comma separated" placeholder="aliases, comma separated" bind:value={editAliases} />
                  </div>
                  <Textarea rows={2} maxlength={memory.limits.maxMeaningText} aria-label="Meaning" bind:value={editMeaning}
                    onkeydown={(event) => { if (event.key === 'Escape') editingTerm = null; else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void saveEntry(entry); }} />
                  <div class="you-actions">
                    <Button size="sm" disabled={busy || !editTerm.trim() || !editMeaning.trim()} onclick={() => void saveEntry(entry)}>Save</Button>
                    <Button size="sm" onclick={() => (editingTerm = null)}>Cancel</Button>
                    <span class="ws-faint small">{editMeaning.length}/{memory.limits.maxMeaningText} · {keyHint('Ctrl+Enter')} saves, Esc cancels</span>
                  </div>
                </div>
              {:else}
                <button type="button" class="you-text" title="Click to edit" onclick={() => editEntry(entry)}>
                  <strong>{entry.term}</strong>{#if entry.aliases.length}<span class="ws-faint"> (also {entry.aliases.join(', ')})</span>{/if}
                  <span class="you-meaning">{entry.meaning}</span>
                </button>
                <div class="you-meta">
                  {#if isNew(entry)}<Chip tone="accent" title="An agent saved this in the last three days">new</Chip>{/if}
                  <span class={`you-by ${entry.by}`}>{entry.by === 'user' ? 'You' : 'Agent'}</span>
                  <span class="ws-faint small">{fmtTime(entry.updatedAt)}</span>
                </div>
                <IconButton action="delete" label={`Delete the term ${entry.term}`} disabled={busy} onclick={() => void act(() => deleteGlossaryEntry(entry.term))} />
              {/if}
            </li>
          {/each}
        </ul>
      {:else if memory.glossary.length}
        <EmptyState line>No term matches “{query.trim()}”.</EmptyState>
      {:else}
        <EmptyState line>No terms yet. Agents add them when you explain a word, or add one below.</EmptyState>
      {/if}
      <div class="you-add" role="group" aria-label="Add a glossary term">
        <div class="you-edit-line">
          <Input class="you-term" aria-label="New term" placeholder="Term" maxlength={60} bind:value={termDraft} />
          <Input class="you-aliases" aria-label="New term aliases" placeholder="Aliases, comma separated (optional)" bind:value={aliasesDraft} />
        </div>
        <Textarea rows={2} maxlength={memory.limits.maxMeaningText} aria-label="New term meaning" placeholder="What you mean by it, in a sentence or two" bind:value={meaningDraft} />
        <div class="you-actions">
          <span class="ws-faint small">{meaningDraft.length}/{memory.limits.maxMeaningText}</span>
          <Button disabled={busy || !termDraft.trim() || !meaningDraft.trim()} onclick={() => void addTerm()}><Icon name="plus" size={12} />Add term</Button>
        </div>
      </div>
    </Card>

    <Card as="section" aria-label="Notes" icon="memory" title="Notes">
      {#snippet actions()}
        {#if query.trim()}
          <Chip variant="count" title="Notes the find keeps">{foundNotes.length} of {memory!.notes.length}</Chip>
        {:else}
          <Chip variant="count" tone={memory!.notes.length >= memory!.limits.maxNotes ? 'warn' : ''}>{memory!.notes.length}/{memory!.limits.maxNotes}</Chip>
        {/if}
      {/snippet}
      <p class="ws-faint small">How you like things done, how you want agents to write, and background that changes how they should help. The newest come first.</p>
      {#if foundNotes.length}
        <ul class="you-list" aria-label="Notes">
          {#each foundNotes as note (note.id)}
            <li class="you-row note">
              <Select options={memory.kinds.map((kind) => ({ value: kind, label: KIND_LABEL[kind] }))} value={note.kind} disabled={busy}
                onchange={(next) => void act(() => updateUserNote(note.id, { kind: next as UserNoteKind }))} ariaLabel="Kind of note" />
              {#if editingNote === note.id}
                <div class="you-edit">
                  <Textarea rows={3} maxlength={memory.limits.maxNoteText} aria-label="Edit note" bind:value={noteEdit}
                    onkeydown={(event) => { if (event.key === 'Escape') editingNote = null; else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void saveNote(note); }} />
                  <div class="you-actions">
                    <Button size="sm" disabled={busy || !noteEdit.trim()} onclick={() => void saveNote(note)}>Save</Button>
                    <Button size="sm" onclick={() => (editingNote = null)}>Cancel</Button>
                    <span class="ws-faint small">{noteEdit.length}/{memory.limits.maxNoteText} · {keyHint('Ctrl+Enter')} saves, Esc cancels</span>
                  </div>
                </div>
              {:else}
                <button type="button" class="you-text" title="Click to edit" onclick={() => editNote(note)}>{note.text}</button>
                <div class="you-meta">
                  {#if isNew(note)}<Chip tone="accent" title="An agent saved this in the last three days">new</Chip>{/if}
                  <span class={`you-by ${note.by}`}>{note.by === 'user' ? 'You' : 'Agent'}</span>
                  <span class="ws-faint small" title={note.id}>{fmtTime(note.updatedAt)}</span>
                </div>
                <IconButton action="delete" label="Delete this note" disabled={busy} onclick={() => void act(() => deleteUserNote(note.id))} />
              {/if}
            </li>
          {/each}
        </ul>
      {:else if memory.notes.length}
        <EmptyState line>No note matches “{query.trim()}”.</EmptyState>
      {:else}
        <EmptyState line>No notes yet. Agents save them as you work with them, or add one below.</EmptyState>
      {/if}
      <div class="you-add" role="group" aria-label="Add a note">
        <Textarea rows={2} maxlength={memory.limits.maxNoteText} aria-label="New note" placeholder="A short fact about you or how you like to work" bind:value={noteText} />
        <div class="you-actions">
          <span class="ws-faint small">{noteText.length}/{memory.limits.maxNoteText}</span>
          <Select options={memory.kinds.map((kind) => ({ value: kind, label: KIND_LABEL[kind] }))} value={noteKind} onchange={(next) => { noteKind = next as UserNoteKind; }} ariaLabel="New note kind" />
          <Button disabled={busy || !noteText.trim()} onclick={() => void addNote()}><Icon name="plus" size={12} />Add note</Button>
        </div>
      </div>
    </Card>

    <Card as="section" aria-label="Limits" icon="sliders" title="Limits">
      {#snippet actions()}
        {#if customised}<Button size="sm" action="undo" disabled={busy} title="Go back to the default limits" onclick={() => void resetLimits()}>Reset to defaults</Button>{/if}
      {/snippet}
      <p class="ws-faint small">
        One set of limits for every folder. Nothing is ever deleted to make room: when a list is full, agents are told to rewrite an entry and you can raise the limit.
        Lowering a limit below what is saved keeps everything and only refuses new entries.
      </p>
      <div class="you-limits">
        {#each LIMIT_FIELDS as field (field.key)}
          <Field label={field.label} hint={field.hint}>
            <Input type="number" min={memory.ranges[field.key][0]} max={memory.ranges[field.key][1]} disabled={busy}
              aria-label={field.label}
              value={limitDraft[field.key] ?? memory.limits[field.key]}
              oninput={(event) => { limitDraft[field.key] = event.currentTarget.value; }}
              onchange={() => void commitLimit(field.key)} />
            <span class="ws-faint small">default {memory.defaults[field.key]} · {memory.ranges[field.key][0]} to {memory.ranges[field.key][1]}</span>
          </Field>
        {/each}
      </div>
    </Card>
  {/if}
</div>

<style>
  .you-page { display: grid; gap: 6px; }
  .you-find { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .you-intro { margin: 0; max-width: 80ch; }
  .you-intro code { font: var(--type-code) var(--mono); color: var(--accent); }
  .you-error { padding: 5px 8px; border: 1px solid var(--error); border-radius: 6px; color: var(--error); }
  .you-loading { display: flex; align-items: center; gap: 8px; }
  .you-switch { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .you-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
  .you-row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: start; gap: 8px; padding: 5px 0; border-bottom: 1px solid var(--border); }
  .you-row:last-child { border-bottom: 0; }
  .you-row.note { grid-template-columns: 128px minmax(0, 1fr) auto auto; }
  .you-row.note .you-edit { grid-column: 2 / -1; }
  .you-text { text-align: left; background: none; border: 0; padding: 0; color: inherit; font: inherit; font-weight: 400; cursor: text; display: grid; gap: 1px; min-width: 0; overflow-wrap: anywhere; }
  .you-text:hover { color: var(--accent); }
  .you-text strong { font-weight: 700; }
  .you-meaning { color: var(--muted); }
  .you-meta { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
  .you-by { font: var(--type-micro) var(--sans); color: var(--muted); }
  .you-by.user { color: var(--accent); }
  .you-edit { grid-column: 1 / -1; display: grid; gap: 4px; }
  .you-edit-line { display: grid; grid-template-columns: minmax(120px, 1fr) minmax(160px, 2fr); gap: 6px; }
  .you-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
  .you-add { display: grid; gap: 4px; padding-top: 6px; border-top: 1px solid var(--border); }
  .you-limits { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 8px 12px; }
</style>
