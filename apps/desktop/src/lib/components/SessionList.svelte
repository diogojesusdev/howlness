<script lang="ts">
import type { SessionSkills, SessionSummary, SkillInfo, SkillUse } from '@howlness/protocol';
import { fmtClock, fmtTime, fmtUsd } from '../format';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let showArchived = $state(false);
let tempOpen = $state(false);
let menuFor = $state<string | null>(null);
/** The session whose conversation is loading (a long timeline can take a moment). */
let openingId = $state<string | null>(null);
/** The session an action (restore, delete) is running on. */
let busyId = $state<string | null>(null);
/** The session whose skill history is open, its data, and the one being fetched. */
let skillsFor = $state<string | null>(null);
let skillsBusy = $state<string | null>(null);
let skillPanel = $state<SessionSkills | null>(null);

const orchestrator = $derived(store.orchestrator);
const work = $derived(store.workSessions);
const launched = $derived(work.filter((session) => orchestrator && session.launchedBy === orchestrator.id));
const plain = $derived(work.filter((session) => !orchestrator || session.launchedBy !== orchestrator.id));
const temporary = $derived(store.temporarySessions);
const archived = $derived(store.archivedSessions);

type Note = { text: string; tone?: 'warn' | 'error' | 'primary' };
/** What a card shows under its name and in its trailing column. */
type CardOptions = { cost: boolean; dim: boolean; menu: boolean };

const PLAIN: CardOptions = { cost: true, dim: false, menu: true };
const PLAIN_DIM: CardOptions = { cost: false, dim: true, menu: true };
const PLAIN_ONLY: CardOptions = { cost: false, dim: false, menu: true };

/**
 * The one line under a session's name: what it needs from you first, then what it
 * is. It stays on one line, so a narrow panel ellipsizes it instead of reflowing it.
 */
function notes(session: SessionSummary): Note[] {
  const list: Note[] = [];
  if (session.hasQuestions || session.state === 'needs') list.push({ text: 'needs you', tone: 'warn' });
  else if (session.state === 'error') list.push({ text: 'error', tone: 'error' });
  if ((session.queued ?? 0) > 0) list.push({ text: `${session.queued} queued`, tone: 'primary' });
  if (session.goalStatus === 'blocked') list.push({ text: 'blocked', tone: 'error' });
  else if (session.goalStatus === 'active') list.push({ text: 'goal', tone: 'primary' });
  if ((session.todosTotal ?? 0) > 0) list.push({ text: `${session.todosDone ?? 0}/${session.todosTotal} steps` });
  list.push({ text: session.presetName ?? 'Default' });
  // Every branch of the app carries the same prefix: without it the branch tells you more per pixel.
  if (session.branch) list.push({ text: session.branch.replace(/^howl\//, '') });
  return list;
}

function orchestratorNote(session: SessionSummary): Note[] {
  return [{ text: session.state === 'running' ? 'working…' : session.state === 'needs' ? 'waiting for you' : 'idle' }];
}

/** The open history, one row per skill, in the order the session first used it. */
const skillGroups = $derived.by(() => {
  const panel = skillPanel;
  if (!panel) return [] as Array<{ name: string; info: SkillInfo | null; uses: SkillUse[] }>;
  const groups = new Map<string, { name: string; info: SkillInfo | null; uses: SkillUse[] }>();
  for (const use of panel.uses) {
    let group = groups.get(use.name);
    if (!group) {
      group = { name: use.name, info: panel.skills.find((skill) => skill.name === use.name) ?? null, uses: [] };
      groups.set(use.name, group);
    }
    group.uses.push(use);
  }
  return [...groups.values()];
});

function closeSkills() {
  skillsFor = null;
  skillPanel = null;
}

async function toggleSkills(session: SessionSummary) {
  if (skillsFor === session.id) {
    closeSkills();
    return;
  }
  menuFor = null;
  closeSkills();
  skillsFor = session.id;
  skillsBusy = session.id;
  try {
    skillPanel = await store.sessionSkills(session.id);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
    skillsFor = null;
  } finally {
    skillsBusy = null;
  }
}

function launchedNote(session: SessionSummary): Note[] {
  return [{ text: (session.branch ?? 'clone').replace(/^howl\//, '') }];
}

function stateDot(session: SessionSummary) {
  if (session.state === 'needs') return 'needs';
  if (session.state === 'running') return 'running';
  if (session.state === 'error') return 'error';
  return '';
}

async function open(session: SessionSummary) {
  menuFor = null;
  if (store.sessionId === session.id && !store.draft) return;
  openingId = session.id;
  try {
    await store.selectSession(session.id);
  } finally {
    openingId = null;
  }
}

function start(kind: 'session' | 'orchestrator') {
  store.newSessionDraft(kind);
}

async function action(session: SessionSummary, kind: 'archive' | 'restore' | 'delete') {
  menuFor = null;
  if (kind === 'delete' && !window.confirm(`Delete ${session.title}?`)) return;
  busyId = session.id;
  try {
    if (kind === 'archive') await store.archiveSession(session.id, true);
    if (kind === 'restore') await store.archiveSession(session.id, false);
    if (kind === 'delete') await store.deleteSession(session.id);
  } finally {
    busyId = null;
  }
}
</script>

<svelte:window
  onclick={(event) => {
    const target = event.target as HTMLElement | null;
    if (menuFor && target && !target.closest('.ws-head-menu')) menuFor = null;
    if (skillsFor && target && !target.closest('.hl-sess-skills-wrap') && !target.closest('.hl-skills-pop')) closeSkills();
  }}
  onkeydown={(event) => { if (event.key === 'Escape') { menuFor = null; closeSkills(); } }} />

{#snippet cardMenu(session: SessionSummary)}
  <span class="ws-head-menu hl-sess-menu">
    <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Session actions" title="Open, archive or delete"
      aria-expanded={menuFor === session.id}
      onclick={() => (menuFor = menuFor === session.id ? null : session.id)}>
      {#if busyId === session.id}<Spinner size={11} />{:else}<Icon name="more" size={14} stroke={2} />{/if}
    </button>
    {#if menuFor === session.id}
      <div class="ws-menu" role="menu">
        <button type="button" class="ws-menu-item" role="menuitem" onclick={() => void open(session)}>
          <Icon name="message-square" size={14} />Open
        </button>
        <button type="button" class="ws-menu-item" role="menuitem" onclick={() => action(session, 'archive')}>
          <Icon name="archive" size={14} />Archive
        </button>
        <button type="button" class="ws-menu-item danger" role="menuitem" onclick={() => action(session, 'delete')}>
          <Icon name="trash" size={14} />Delete…
        </button>
      </div>
    {/if}
  </span>
{/snippet}

{#snippet sessionCard(session: SessionSummary, line: Note[], options: CardOptions)}
  <div class="hl-sess-row">
    <div class="ws-card hl-sess" class:on={store.sessionId === session.id} class:hl-dim={options.dim}
      role="button" tabindex="0" title={session.title}
      onclick={() => void open(session)}
      onkeydown={(event) => {
        // Enter on the skills chip or the ··· below belongs to that control, not to the card.
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void open(session); }
      }}>
      <span class="hl-sess-mark">
        {#if openingId === session.id}<Spinner size={11} />{:else}<span class={`ws-state ${stateDot(session)}`}></span>{/if}
      </span>
      <span class="hl-sess-body">
        <span class="hl-sess-line">
          <span class="hl-sess-title">{session.title || 'Untitled session'}</span>
          {#if (session.skillsUsed?.length ?? 0) > 0}
            <span class="hl-sess-skills-wrap">
              <button type="button" class="hl-sess-skills" aria-expanded={skillsFor === session.id}
                aria-label={`Skills used in ${session.title}: ${session.skillsUsed!.join(', ')}`}
                title={`Skills used: ${session.skillsUsed!.join(', ')}`}
                onclick={(event) => { event.stopPropagation(); void toggleSkills(session); }}>
                {#if skillsBusy === session.id}<Spinner size={10} />{:else}<Icon name="sparkles" size={11} />{/if}{session.skillsUsed!.length}
              </button>
            </span>
          {/if}
          {#if (session.subagentsRunning ?? 0) > 0}<span class="ws-sa-badge" title={`${session.subagentsRunning} sub-agent${session.subagentsRunning === 1 ? '' : 's'} working`}><Icon name="git-fork" size={11} /> {session.subagentsRunning}</span>{/if}
          {#if options.cost && session.costUsd > 0}<span class="hl-sess-num">{fmtUsd(session.costUsd)}</span>{/if}
        </span>
        <span class="hl-sess-line hl-sess-meta">
          <span class="hl-sess-context">
            {#each line as note, index}{#if index > 0}<span class="hl-sess-dot">·</span>{/if}<span class:hl-warn={note.tone === 'warn'} class:hl-error={note.tone === 'error'} class:hl-primary={note.tone === 'primary'}>{note.text}</span>{/each}
          </span>
          <span class="hl-sess-num">{fmtTime(session.updatedAt)}</span>
        </span>
      </span>
    </div>
    {#if skillsFor === session.id}
      <div class="ws-menu hl-skills-pop" role="dialog" tabindex="-1" aria-label={`Skills used in ${session.title}`}>
        <div class="hl-skills-head"><span>Skills used</span><span class="hl-skills-count">{skillGroups.length}</span></div>
        {#if skillsBusy === session.id}
          <div class="hl-skills-busy"><Spinner size={11} /> Loading…</div>
        {:else if skillGroups.length === 0}
          <div class="hl-skills-busy">Nothing recorded yet.</div>
        {:else}
          {#each skillGroups as group (group.name)}
            <div class="hl-skills-row">
              <div class="hl-skills-name">
                <Icon name="sparkles" size={12} />
                <span class="hl-skills-title" title={group.info?.path ?? group.name}>{group.name}</span>
                <span class="hl-skills-src" title={group.info?.path ?? 'This skill is no longer on disk'}>{group.info?.source ?? 'gone'}</span>
              </div>
              <div class="hl-skills-times">
                {#each group.uses as use}
                  <span class="hl-skills-time" title={`${use.how === 'read' ? 'opened the skill file' : 'picked for this session'} · ${new Date(use.at).toLocaleString()}`}>{fmtClock(use.at, true)}</span>
                {/each}
              </div>
            </div>
          {/each}
        {/if}
      </div>
    {/if}
    {#if options.menu}{@render cardMenu(session)}{/if}
  </div>
{/snippet}

<aside class="ws-sessions" aria-label="Sessions">
  <div class="ws-sessions-head">
    <h3 class="ws-sessions-title">{showArchived ? 'Archived' : 'Sessions'}</h3>
    <button type="button" class="ws-btn-small hl-head-btn" class:on={showArchived} aria-pressed={showArchived}
      title={showArchived ? 'Back to the sessions' : 'Sessions that were archived'}
      onclick={() => (showArchived = !showArchived)}>
      {#if showArchived}<Icon name="arrow-left" size={13} />Sessions{:else}<Icon name="archive" size={13} />Archived{#if archived.length > 0}<span class="hl-head-count">{archived.length}</span>{/if}{/if}
    </button>
  </div>

  {#if showArchived}
    <section class="hl-group" aria-label="Archived sessions">
      {#each archived as session (session.id)}
        <div class="ws-card hl-sess hl-dim" role="button" tabindex="0" title={session.title}
          onclick={() => void open(session)}
          onkeydown={(event) => { if (event.key === 'Enter' || event.key === ' ') void open(session); }}>
          <span class="hl-sess-mark">
            {#if openingId === session.id}<Spinner size={11} />{:else}<Icon name="archive" size={12} />{/if}
          </span>
          <span class="hl-sess-body">
            <span class="hl-sess-line"><span class="hl-sess-title">{session.title}</span></span>
            <span class="hl-sess-line hl-sess-meta">
              <span class="hl-sess-context">{session.kind} · archived {fmtTime(session.archivedAt)}</span>
            </span>
          </span>
          <span class="hl-act">
            <button type="button" class="ws-btn-tiny ws-btn-icon" title="Restore this session" aria-label="Restore"
              disabled={busyId === session.id}
              onclick={(event) => { event.stopPropagation(); void action(session, 'restore'); }}>
              {#if busyId === session.id}<Spinner size={11} />{:else}<Icon name="archive-restore" size={13} />{/if}
            </button>
            <button type="button" class="ws-btn-tiny ws-btn-icon" title="Delete this session for good" aria-label="Delete"
              disabled={busyId === session.id}
              onclick={(event) => { event.stopPropagation(); void action(session, 'delete'); }}>
              <Icon name="trash" size={13} />
            </button>
          </span>
        </div>
      {/each}
      {#if archived.length === 0}<p class="ws-faint small hl-group-empty">Nothing archived.</p>{/if}
    </section>
  {:else}
    {#if orchestrator}
      <section class="hl-group" aria-label="Orchestrator">
        <header class="hl-group-head">
          <span class="hl-group-label"><Icon name="workflow" size={12} />Orchestrator</span>
          {#if orchestrator.costUsd > 0}<span class="hl-group-cost">{fmtUsd(orchestrator.costUsd)}</span>{/if}
        </header>
        {@render sessionCard(orchestrator, orchestratorNote(orchestrator), PLAIN_ONLY)}
      </section>
    {:else}
      <button type="button" class="ws-btn-small hl-start" title="A session that knows and drives the other sessions of this scope"
        onclick={() => start('orchestrator')}>
        <Icon name="workflow" size={14} />Start an orchestrator
      </button>
    {/if}

    {#if launched.length > 0}
      <section class="hl-group" aria-label="Launched by the orchestrator">
        <header class="hl-group-head">
          <span class="hl-group-label"><Icon name="orbit" size={12} />Launched</span>
          <span class="hl-group-count">{launched.length}</span>
        </header>
        {#each launched as session (session.id)}
          {@render sessionCard(session, launchedNote(session), PLAIN_ONLY)}
        {/each}
      </section>
    {/if}

    <section class="hl-group" aria-label="Work sessions">
      <header class="hl-group-head">
        <span class="hl-group-label">Work sessions</span>
        <span class="hl-group-count">{plain.length}</span>
        <button type="button" class="ws-btn-tiny ws-btn-icon hl-group-add" title="New session in this repo or folder"
          aria-label="New session in this repo or folder" onclick={() => start('session')}>
          <Icon name="plus" size={14} stroke={2} />
        </button>
      </header>
      {#each plain as session (session.id)}
        {@render sessionCard(session, notes(session), PLAIN)}
      {/each}
      {#if plain.length === 0}<p class="ws-faint small hl-group-empty">No session yet.</p>{/if}
    </section>

    {#if temporary.length > 0}
      <section class="hl-group" aria-label="Temporary sessions">
        <header class="hl-group-head">
          <button type="button" class="hl-group-toggle" aria-expanded={tempOpen} onclick={() => (tempOpen = !tempOpen)}>
            <Icon name={tempOpen ? 'chevron-down' : 'chevron-right'} size={11} />Temporary
          </button>
          <span class="hl-group-count">{temporary.length}</span>
        </header>
        {#if tempOpen}
          {#each temporary as session (session.id)}
            {@render sessionCard(session, [{ text: 'run session' }], PLAIN_DIM)}
          {/each}
        {/if}
      </section>
    {/if}
  {/if}
</aside>

<style>
  .ws-sessions-head .hl-head-btn.on { color: #edd9b7; border-color: var(--primary); background: rgba(217, 164, 65, 0.12); }
  .hl-head-count { margin-left: 5px; color: var(--faint); }
  .hl-start { width: 100%; }

  /* One session = a card with its name on one line and one line of context under it:
     nothing reflows in the narrow column, and nothing is centered by the button. */
  .hl-sess-row { position: relative; display: flex; align-items: center; gap: 2px; min-width: 0; }
  .hl-sess-row > .ws-card { flex: 1; min-width: 0; }
  .hl-sess { align-items: flex-start; gap: 7px; padding: 6px 9px; text-align: left; }
  .hl-sess-mark { flex: none; display: flex; align-items: center; justify-content: center; width: 10px; height: 18px; margin-top: 1px; color: var(--faint); }
  .hl-sess-body { flex: 1; min-width: 0; display: grid; gap: 1px; }
  .hl-sess-line { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .hl-sess-title { flex: 1; min-width: 0; font-size: 13px; font-weight: 600; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hl-sess:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(217, 164, 65, 0.35); }
  .hl-sess-meta { color: var(--muted); font-size: 11px; line-height: 1.35; }
  .hl-sess-context { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hl-sess-num { flex: none; color: var(--faint); font: 11px var(--mono); white-space: nowrap; }
  .hl-sess-dot { margin: 0 5px; color: var(--faint); }
  .hl-warn { color: var(--warn); }
  .hl-error { color: var(--error); }
  .hl-primary { color: var(--primary); }
  .hl-dim { background: transparent; }
  .hl-dim .hl-sess-title { color: var(--muted); font-weight: 500; }
  .hl-act { flex: none; display: flex; align-items: center; gap: 3px; }
  .ws-card.on { border-color: var(--primary); background: #2a2413; }
  .ws-state { width: 7px; height: 7px; border: 1px solid var(--faint); flex: 0 0 7px; }
  .ws-state.running { background: var(--info); border-color: var(--info); animation: hl-pulse 1.6s infinite; }
  .ws-state.needs { background: var(--warn); border-color: var(--warn); }
  .ws-state.error { background: var(--error); border-color: var(--error); }

  /* The group a session belongs to is a small caption, not another box: cards keep the panel's width */
  .hl-group { display: grid; gap: 3px; min-width: 0; }
  .hl-group-head { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 3px 2px 0; }
  .hl-group-label { flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: 5px; color: var(--muted); font-size: 10.5px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hl-group-label :global(.hl-ico) { opacity: .8; }
  .hl-group-count { flex: none; color: var(--faint); font: 11px var(--mono); }
  .hl-group-cost { flex: none; color: var(--faint); font: 11px var(--mono); }
  .hl-group-add { flex: none; width: 24px; min-width: 24px; height: 24px; }
  .hl-group-toggle { flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: 5px; padding: 0; border: 0; background: transparent; color: var(--faint); font-family: inherit; font-size: 10.5px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; cursor: pointer; }
  .hl-group-toggle:hover { color: var(--text); }
  .hl-group-empty { margin: 0; padding: 1px 2px; }

  /* The ··· sits on the panel, not in a box of its own, and stays quiet until the row is used */
  .hl-sess-menu { flex: none; align-self: center; }
  .hl-sess-menu > .ws-btn-tiny { border-color: transparent; background: transparent; color: var(--faint); }
  .hl-sess-row:hover .hl-sess-menu > .ws-btn-tiny, .hl-sess-menu > .ws-btn-tiny:focus-visible, .hl-sess-menu > .ws-btn-tiny[aria-expanded="true"] { color: var(--text); background: rgba(240, 228, 212, 0.1); }

  /* Skills: a count on the card, and on click the moments each skill was used */
  .hl-sess-skills-wrap { flex: none; display: inline-flex; }
  .hl-sess-skills { display: inline-flex; align-items: center; gap: 3px; height: 17px; padding: 0 5px; border: 1px solid var(--border-strong); background: transparent; color: var(--muted); font: 10px var(--mono); line-height: 1; cursor: pointer; }
  .hl-sess-skills:hover, .hl-sess-skills[aria-expanded="true"] { color: #edd9b7; border-color: var(--primary); background: rgba(217, 164, 65, 0.14); }
  /* The history hangs under the row it describes, as wide as the row, so it never leaves the panel */
  .hl-skills-pop { left: 0; top: calc(100% - 1px); width: 252px; min-width: 0; max-width: 100%; max-height: 320px; overflow-y: auto; }
  .hl-skills-head { display: flex; align-items: center; gap: 6px; padding: 2px 4px 6px; color: var(--muted); font-size: 10px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
  .hl-skills-count { margin-left: auto; color: var(--faint); font: 10.5px var(--mono); }
  .hl-skills-busy { display: flex; align-items: center; gap: 6px; padding: 2px 6px 6px; color: var(--faint); font-size: 12px; }
  .hl-skills-row { display: grid; gap: 3px; padding: 5px 6px; border-top: 1px solid var(--border); }
  .hl-skills-name { display: flex; align-items: center; gap: 6px; min-width: 0; color: var(--text); font-size: 12.5px; font-weight: 600; }
  .hl-skills-name :global(.hl-ico) { flex: none; color: var(--primary); opacity: .9; }
  .hl-skills-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-skills-src { flex: none; margin-left: auto; max-width: 46%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--faint); font-size: 10.5px; font-weight: 500; }
  .hl-skills-times { display: flex; flex-wrap: wrap; gap: 3px; }
  .hl-skills-time { padding: 0 5px; border: 1px solid var(--border-strong); color: var(--muted); font: 10.5px var(--mono); line-height: 16px; }
</style>
