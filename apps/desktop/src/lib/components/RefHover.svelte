<script lang="ts">
import Loading from '../ui/Loading.svelte';
  /**
   * The hover card of reference chips (pull requests, Jira issues, OpenSpec tasks, workspace artifacts) and the look of the chips
   * themselves. One instance lives in the app shell and listens on the document, so every rendered message
   * gets it without wiring.
   */
  import { jiraTitle, jiraUrl } from '../chips';
  import { artifactCardFacts } from '../artifactCard';
  import { isOutsideFilePath, parseInternalHref } from '../internalLinks';
  import { CONTEXT_LINES, readSnippet, withContext, type Snippet } from '../fileSnippet';
  import { codeFileUrl } from '../codeFiles';
  import { sessionCardFacts } from '../sessionCard';
  import FileSnippet from './FileSnippet.svelte';
  import FailingCheckList from './FailingCheckList.svelte';
  import Markdown from './Markdown.svelte';
  import { openInternal } from '../openInternal';
  import { refs } from '../refs.svelte';
  import { store } from '../store.svelte';
  import type { IconName } from '../icons';
  import Icon from './Icon.svelte';
  import { IconButton } from '../ui';

  type Card = { el: HTMLElement; anchorTop: number; anchorLeft: number; kind: 'pr' | 'jira' | 'task' | 'file' | 'session' | 'artifact'; data: Record<string, string>; left: number; top: number | null; bottom: number | null; /** The px the card may use on the side it opened. */ room: number };

  let card = $state<Card | null>(null);
  let snippet = $state<Snippet | null>(null);
  /** How many blocks of context the reader asked for beyond the first one, above and below the linked lines. */
  let extra = $state({ above: 0, below: 0 });
  let snippetSeq = 0;
  /** Width of a file card in px; the stylesheet below uses the same number. */
  const FILE_CARD_WIDTH = 920;
  /** A session card is a handful of lines: narrow, so it never covers the sentence it explains. */
  const SESSION_CARD_WIDTH = 400;
  const ARTIFACT_CARD_WIDTH = 400;
  const fileTarget = $derived.by(() => {
    const target = card?.kind === 'file' ? parseInternalHref(card.data.hl ?? '') : null;
    return target?.kind === 'file' ? target : null;
  });
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;

  const prTarget = $derived(card?.kind === 'pr' && card.data.repo
    ? { kind: 'pr' as const, host: card.data.host || null, repo: card.data.repo, number: Number(card.data.number) }
    : null);
  const pr = $derived(prTarget ? refs.pr(prTarget) : undefined);
  const task = $derived(card?.kind === 'task' && card.data.change && card.data.task ? refs.task(card.data.change, card.data.task) : undefined);
  const jiraLookup = $derived(card?.kind === 'jira' ? refs.jira(card.data.key ?? '') : undefined);
  /**
   * A session link carries only its id: the card reads the session from the app's list, so a session that starts,
   * stops or is renamed while the card is open changes with it, and a hover costs no request.
   */
  const sessionTarget = $derived(card?.kind === 'session' ? parseInternalHref(card.data.hl ?? '') : null);
  const session = $derived(sessionTarget?.kind === 'session' ? store.session(sessionTarget.id) : null);
  const sessionFacts = $derived(session
    ? sessionCardFacts(session, { workspace: store.app?.scopes.find((entry) => entry.id === session.scopeId)?.label ?? null })
    : null);
  /** An artifact link carries its id; the card reads the workspace's artifact list, loaded on open if needed. */
  let artifactLoading = $state(false);
  let artifactLoadSeq = 0;
  const artifactTarget = $derived.by(() => {
    if (card?.kind !== 'artifact') return null;
    const id = artifactIdOf(card.data);
    return id ? { kind: 'artifact' as const, id } : null;
  });
  const artifactFacts = $derived(artifactTarget
    ? artifactCardFacts(artifactTarget.id, {
      artifacts: store.repoArtifacts,
      deleted: store.deletedArtifacts,
      loaded: store.artifactsScope === store.scopeId,
      loading: artifactLoading,
    })
    : null);

  const jira = $derived(card?.kind === 'jira' ? {
    key: card.data.key ?? '',
    title: (jiraLookup?.status === 'ok' ? jiraLookup.data.title : null) || card.data.refTitle || jiraTitle(card.data.key ?? ''),
    status: jiraLookup?.status === 'ok' ? jiraLookup.data.status ?? null : null,
    url: jiraUrl(card.data.key ?? '', { jiraBase: store.app?.settings.jiraBaseUrl ?? null }),
  } : null);

  function artifactIdOf(data: Record<string, string>): string {
    if (data.artifact) return data.artifact;
    const target = parseInternalHref(data.hl ?? '');
    return target?.kind === 'artifact' ? target.id : '';
  }

  function chipOf(event: Event): HTMLElement | null {
    const node = event.target;
    return node instanceof Element ? node.closest<HTMLElement>('.hl-ref, [data-hl]') : null;
  }

  function show(el: HTMLElement) {
    // A chip says what it is (`data-ref`); a plain internal link is only known by its `data-hl`, and of those only a
    // file and a session have a card.
    const link = el.dataset.ref ? null : parseInternalHref(el.dataset.hl ?? '');
    const kind = (el.dataset.ref ?? (link?.kind === 'file' || link?.kind === 'session' || link?.kind === 'artifact' ? link.kind : undefined)) as Card['kind'] | undefined;
    if (kind !== 'pr' && kind !== 'jira' && kind !== 'task' && kind !== 'file' && kind !== 'session' && kind !== 'artifact') return;
    const rect = el.getBoundingClientRect();
    const width = kind === 'file' ? FILE_CARD_WIDTH : kind === 'session' ? SESSION_CARD_WIDTH : kind === 'artifact' ? ARTIFACT_CARD_WIDTH : 560;
    const tall = kind === 'file' ? 520 : 200;
    // Open on the side with the most room, and let the card use what that side has: a file card carries lines of
    // context now, and a card that runs off the window hides the lines it is there to show.
    const roomBelow = Math.max(0, window.innerHeight - rect.bottom - 12);
    const roomAbove = Math.max(0, rect.top - 12);
    const flip = roomBelow < tall && roomAbove > roomBelow;
    card = {
      el,
      anchorTop: rect.top,
      anchorLeft: rect.left,
      kind,
      data: { ...el.dataset } as Record<string, string>,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - (Math.min(width, window.innerWidth - 16) + 20))),
      top: flip ? null : rect.bottom + 6,
      bottom: flip ? window.innerHeight - rect.top + 6 : null,
      room: Math.max(220, flip ? roomAbove : roomBelow),
    };
    const scopeId = store.scopeId;
    if (kind === 'file') {
      const target = parseInternalHref(card.data.hl ?? '');
      snippet = null;
      extra = { above: 0, below: 0 };
      const seq = ++snippetSeq;
      // The window of context around the linked lines comes with the read, so expanding or collapsing it later asks for
      // nothing: `withContext` cuts another block out of the same text.
      if (target?.kind === 'file' && scopeId) void readSnippet(`/api/scopes/${encodeURIComponent(scopeId)}`, target.path, target.from, target.to, codeFileUrl(scopeId), store.sessionId ? `/api/sessions/${encodeURIComponent(store.sessionId)}/linked-file` : null, CONTEXT_LINES).then((read) => { if (seq === snippetSeq) snippet = read; });
      return;
    }
    if (kind === 'jira' && card.data.key) void refs.loadJira(card.data.key);
    if (kind === 'artifact') {
      artifactLoading = false;
      const seq = ++artifactLoadSeq;
      if (scopeId && artifactIdOf(card.data) && store.artifactsScope !== scopeId) {
        artifactLoading = true;
        void store.loadArtifacts(scopeId).finally(() => { if (seq === artifactLoadSeq) artifactLoading = false; });
      }
      return;
    }
    if (!scopeId) return;
    if (kind === 'pr' && card.data.repo) void refs.loadPr(scopeId, { kind: 'pr', host: card.data.host || null, repo: card.data.repo, number: Number(card.data.number) });
    if (kind === 'task' && card.data.change && card.data.task) void refs.loadTask(scopeId, card.data.change, card.data.task);
  }

  function onOver(event: MouseEvent) {
    const el = chipOf(event);
    if (!el) return;
    clearTimeout(hideTimer);
    if (card?.el === el) return;
    clearTimeout(showTimer);
    showTimer = setTimeout(() => show(el), card ? 60 : 250);
  }

  function onOut(event: MouseEvent) {
    const el = chipOf(event);
    if (!el) return;
    const next = event.relatedTarget;
    if (next instanceof Node && el.contains(next)) return;
    clearTimeout(showTimer);
    hideTimer = setTimeout(() => (card = null), 160);
  }

  /**
   * A scroll that moves the anchor away closes the card; scrolling the card's own code must not, and neither must a
   * scroll that leaves the chip where it was (a streaming session scrolling another pane, a log growing below).
   */
  function onScroll(event: Event) {
    const target = event.target;
    if (target instanceof Node && target.parentElement?.closest('.hl-refcard')) return;
    if (card) {
      // A chip re-rendered by an update is gone from the page; the card keeps its place until the mouse leaves it.
      if (!card.el.isConnected) return;
      const rect = card.el.getBoundingClientRect();
      if (Math.abs(rect.top - card.anchorTop) < 2 && Math.abs(rect.left - card.anchorLeft) < 2) return;
    }
    close();
  }

  function close() {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    card = null;
  }

  function prState(state: string, draft: boolean): { label: string; icon: IconName; tone: string } {
    if (draft) return { label: 'Draft', icon: 'git-pull-request-draft', tone: '' };
    if (state === 'MERGED') return { label: 'Merged', icon: 'git-merge', tone: 'merged' };
    if (state === 'CLOSED') return { label: 'Closed', icon: 'git-pull-request-closed', tone: 'bad' };
    return { label: 'Open', icon: 'git-pull-request', tone: 'ok' };
  }

  function open() {
    if (!card) return;
    const { kind, data } = card;
    if (kind === 'pr' && prTarget) openInternal(prTarget);
    if (kind === 'jira') openInternal({ kind: 'jira', key: data.key ?? '' });
    if (kind === 'task') openInternal({ kind: 'task', change: data.change || null, id: data.task ?? '' });
    // `openSession` rather than `openInternal`: a session named here may belong to another workspace, and opening it
    // has to switch the scope with it.
    if (kind === 'session' && session) void store.openSessionFromCard(session.scopeId, session.id);
    if (kind === 'artifact' && artifactTarget) openInternal(artifactTarget);
    if (kind === 'file' && fileTarget) openInternal(snippet?.status === 'ok' && !snippet.artifact ? { ...fileTarget, path: snippet.path } : fileTarget);
    close();
  }
</script>

<svelte:document onmouseover={onOver} onmouseout={onOut} onscrollcapture={onScroll} onkeydown={(event) => { if (event.key === 'Escape') close(); }} />

{#if card}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="hl-refcard"
    class:wide={card.kind === 'file'}
    class:compact={card.kind === 'session' || card.kind === 'artifact'}
    style:left="{card.left}px"
    style:top={card.top === null ? undefined : `${card.top}px`}
    style:bottom={card.bottom === null ? undefined : `${card.bottom}px`}
    style:--hl-refcard-room="{card.room}px"
    onmouseenter={() => clearTimeout(hideTimer)}
    onmouseleave={() => { hideTimer = setTimeout(() => (card = null), 160); }}
  >
    {#if card.kind === 'artifact'}
      {#if !artifactFacts || artifactFacts.state === 'loading'}
        <div class="hl-refcard-head"><Icon name="artifact" size={13} /><span class="hl-refcard-title">Loading artifact…</span></div>
      {:else if artifactFacts.state === 'deleted'}
        <div class="hl-refcard-head">
          <Icon name="artifact" size={13} />
          <span class="hl-refcard-title">{artifactFacts.title}</span>
          <span class="hl-refcard-state bad">Deleted</span>
        </div>
        <p class="hl-refcard-note">Deleted on {new Date(artifactFacts.deletedAt).toLocaleString()}.</p>
      {:else if artifactFacts.state === 'missing'}
        <div class="hl-refcard-head">
          <Icon name="artifact" size={13} />
          <span class="hl-refcard-title">{card.data.refTitle || 'Artifact'}</span>
          <span class="hl-refcard-state warn">Not found</span>
        </div>
        <p class="hl-refcard-note">This artifact is not in this workspace's artifacts. It may belong to another repo or folder.</p>
      {:else}
        {@const facts = artifactFacts}
        <div class="hl-refcard-head">
          <Icon name={facts.icon} size={13} />
          <span class="hl-refcard-title">{facts.artifact.title}</span>
          <span class="hl-refcard-state">{facts.kind}</span>
        </div>
        {#if facts.summary}<p class="hl-refcard-summary">{facts.summary}</p>{/if}
        <p class="hl-refcard-note">{facts.publisher} · updated {new Date(facts.artifact.updatedAt).toLocaleString()}</p>
        <button type="button" class="hl-refcard-open" onclick={open}><Icon name="artifact" size={11} />Open in Artifacts</button>
      {/if}
    {:else if card.kind === 'session'}
      {#if !session || !sessionFacts}
        <div class="hl-refcard-head"><Icon name="messages" size={13} /><span class="hl-refcard-title">That session no longer exists.</span></div>
      {:else}
        <div class="hl-refcard-head">
          <Icon name="messages" size={13} />
          {#if sessionFacts.emoji}<span aria-hidden="true">{sessionFacts.emoji}</span>{/if}
          <span class="hl-refcard-title">{sessionFacts.title}</span>
          <span class="hl-refcard-state {sessionFacts.tone}">{sessionFacts.state}</span>
        </div>
        {#if sessionFacts.model || sessionFacts.preset}
          <p class="hl-refcard-note">{[sessionFacts.model, sessionFacts.preset].filter(Boolean).join(' · ')}</p>
        {/if}
        {#if sessionFacts.place || sessionFacts.workspace}
          <p class="hl-refcard-note">{[sessionFacts.place, sessionFacts.workspace].filter(Boolean).join(' · ')}</p>
        {/if}
        {#if sessionFacts.cost || sessionFacts.todos || sessionFacts.changed}
          <p class="hl-refcard-note">{[sessionFacts.cost, sessionFacts.todos, sessionFacts.changed].filter(Boolean).join(' · ')}</p>
        {/if}
        <button type="button" class="hl-refcard-open" onclick={open}><Icon name="arrow-up-right" size={11} />Open the session</button>
      {/if}
    {:else if card.kind === 'pr' && prTarget}
      <div class="hl-refcard-head">
        <Icon name="git-pull-request" size={13} />
        <span class="hl-refcard-id">{prTarget.repo}#{prTarget.number}</span>
        {#if pr?.status === 'ok'}
          {@const state = prState(pr.data.state, pr.data.draft)}
          <span class="hl-refcard-state {state.tone}"><Icon name={state.icon} size={11} />{state.label}</span>
        {/if}
      </div>
      {#if !pr || pr.status === 'loading'}
        <p class="hl-refcard-text" class:ws-faint={!card.data.refTitle}>{card.data.refTitle || 'Loading title…'}</p>
      {:else if pr.status === 'ok'}
        <p class="hl-refcard-text">{pr.data.title}</p>
        <div class="hl-refcard-facts">
          {#if pr.data.conflict}<span class="bad"><Icon name="triangle-alert" size={11} />conflicts with its base</span>{/if}
          {#if pr.data.checks}
            {#if pr.data.checks.failing}<span class="bad"><Icon name="circle-x" size={11} />{pr.data.checks.failing} failing</span>{/if}
            {#if pr.data.checks.pending}<span class="warn"><Icon name="clock" size={11} />{pr.data.checks.pending} running</span>{/if}
            {#if pr.data.checks.passing && !pr.data.checks.failing && !pr.data.checks.pending}<span class="ok"><Icon name="circle-check" size={11} />checks pass</span>{/if}
          {/if}
          {#if pr.data.review === 'approved'}<span class="ok"><Icon name="check" size={11} />approved</span>{/if}
          {#if pr.data.review === 'changes_requested'}<span class="bad"><Icon name="circle-alert" size={11} />changes requested</span>{/if}
        </div>
        {#if pr.data.checks?.failing && store.scopeId}
          <FailingCheckList scopeId={store.scopeId} target={{ kind: 'pr', host: pr.data.host, repo: pr.data.repo, number: pr.data.number }} label={`Failing checks of #${pr.data.number}`} />
        {/if}
      {:else}
        {#if card.data.refTitle}<p class="hl-refcard-text">{card.data.refTitle}</p>{/if}<p class="hl-refcard-note">Could not read this pull request: {pr.message}</p>
      {/if}
      <button type="button" class="hl-refcard-open" onclick={open}><Icon name="github" size={11} />Open on GitHub</button>
    {:else if card.kind === 'jira' && jira}
      <div class="hl-refcard-head"><Icon name="ticket" size={13} /><span class="hl-refcard-id">{jira.key}</span>{#if jira.status}<span class="hl-refcard-state">{jira.status}</span>{/if}</div>
      <p class="hl-refcard-text" class:ws-faint={!jira.title}>{jira.title ?? (!jiraLookup || jiraLookup.status === 'loading' ? 'Loading title…' : jiraLookup.status === 'error' ? `Could not read this issue from Jira: ${jiraLookup.message}` : 'No title for this issue.')}</p>
      {#if jira.url}
        <button type="button" class="hl-refcard-open" onclick={open}><Icon name="jira" size={11} />Open in Jira</button>
      {:else}
        <p class="hl-refcard-note">Add your Jira address in Settings to make this a link.</p>
      {/if}
    {:else if card.kind === 'file' && fileTarget}
      {@const artifact = snippet?.status === 'ok' ? snippet.artifact : undefined}
      <div class="hl-refcard-head">
        <Icon name={artifact ? 'artifact' : 'file-code'} size={13} />
        <span class="hl-refcard-id">{artifact?.title ?? fileTarget.path.split(/[\\/]/).pop()}</span>
        {#if artifact}<span class="hl-refcard-state">artifact of this session</span>
        {:else if fileTarget.from}<span class="hl-refcard-state">{fileTarget.to ? `lines ${fileTarget.from}–${fileTarget.to}` : `line ${fileTarget.from}`}</span>{/if}
      </div>
      <p class="hl-refcard-note">{fileTarget.path}</p>
      {#if !snippet}
        <Loading what="the lines" />
      {:else if snippet.status === 'ok'}
        {@const view = withContext(snippet, CONTEXT_LINES + extra.above, CONTEXT_LINES + extra.below)}
        <div class="hl-refcard-code">
          <FileSnippet snippet={view}
            onMoreAbove={() => (extra = { ...extra, above: extra.above + CONTEXT_LINES })}
            onMoreBelow={() => (extra = { ...extra, below: extra.below + CONTEXT_LINES })}
            onCollapse={extra.above || extra.below ? () => (extra = { above: 0, below: 0 }) : null} />
        </div>
        <button type="button" class="hl-refcard-open" onclick={open}><Icon name={artifact ? 'artifact' : 'file-code'} size={11} />{artifact ? 'Open in Artifacts' : 'Open in Files'}</button>
      {:else}
        <p class="hl-refcard-text ws-faint">{snippet.message}</p>
        {#if isOutsideFilePath(fileTarget.path)}
          <IconButton action="open-vscode" label="Open file in VS Code" onclick={open} />
        {/if}
      {/if}
    {:else if card.kind === 'task'}
      <div class="hl-refcard-head">
        <Icon name="list-checks" size={13} />
        <span class="hl-refcard-id">Task {card.data.task}</span>
        {#if task?.status === 'ok'}
          <span class="hl-refcard-state {task.data.done ? 'ok' : ''}"><Icon name={task.data.done ? 'circle-check' : 'circle-dot'} size={11} />{task.data.done ? 'Done' : 'Open'}</span>
        {/if}
      </div>
      {#if !card.data.change}
        <p class="hl-refcard-text ws-faint">This task is not tied to a change.</p>
      {:else if !task || task.status === 'loading'}
        <Loading what="the task" />
      {:else if task.status === 'ok'}
        <div class="hl-refcard-text hl-refcard-md"><Markdown text={task.data.text} /></div>
        <p class="hl-refcard-note">{task.data.section ? `${task.data.section} · ` : ''}{task.data.path}:{task.data.line}</p>
        <button type="button" class="hl-refcard-open" onclick={open}><Icon name="file-code" size={11} />{task.data.filePath ? 'Open in Files' : 'Open the change'}</button>
      {:else}
        <p class="hl-refcard-text ws-faint">{task.message}</p>
      {/if}
    {/if}
  </div>
{/if}

<style>
  .hl-refcard {
    position: fixed; z-index: 1000; width: max-content; min-width: min(560px, calc(100vw - 16px)); max-width: min(920px, calc(100vw - 16px));
    padding: 9px 11px; background: var(--surface); border: 1px solid var(--border-strong); box-shadow: var(--shadow-pop);
    display: grid; gap: 6px; font: var(--type-hint)/1.45 var(--field);
  }
  .hl-refcard.wide { width: min(920px, calc(100vw - 16px)); }
  /* The code is the only part that can be long: it scrolls inside the card, sized to the room the card opened with. */
  .hl-refcard-code { min-height: 0; max-height: min(360px, calc(var(--hl-refcard-room, 460px) - 108px)); overflow: auto; border: 1px solid var(--border); }
  /* A session card is a few short lines: it stays narrow so it never covers the sentence it explains. */
  .hl-refcard.compact { min-width: min(280px, calc(100vw - 16px)); max-width: min(400px, calc(100vw - 16px)); }
  .hl-refcard-head { display: flex; align-items: center; gap: 6px; color: var(--accent); }
  .hl-refcard-id { font: 600 var(--type-code) var(--mono); }
  .hl-refcard-title { min-width: 0; font: 600 var(--type-hint) var(--field); color: var(--text); overflow-wrap: anywhere; }
  .hl-refcard-state.warn { color: var(--warn); }
  .hl-refcard-state { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; font: var(--type-hint) var(--sans); color: var(--muted); }
  .hl-refcard-state.ok, .hl-refcard-facts .ok { color: var(--ok); }
  .hl-refcard-state.bad, .hl-refcard-facts .bad { color: var(--error); }
  .hl-refcard-state.merged { color: var(--lead-workspace-master-text); }
  .hl-refcard-facts .warn { color: var(--warn); }
  .hl-refcard-text { margin: 0; color: var(--text); overflow-wrap: anywhere; }
  .hl-refcard-summary { margin: 0; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hl-refcard-md :global(.hl-prose > :first-child) { margin-top: 0; }
  .hl-refcard-md :global(.hl-prose > :last-child) { margin-bottom: 0; }
  .hl-refcard-note { margin: 0; font: var(--type-hint) var(--sans); color: var(--faint); overflow-wrap: anywhere; }
  .hl-refcard-facts { display: flex; flex-wrap: wrap; gap: 4px 12px; font: var(--type-hint) var(--sans); }
  .hl-refcard-facts span { display: inline-flex; align-items: center; gap: 4px; }
  .hl-refcard-open {
    justify-self: start; display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px;
    border: 1px solid var(--border); background: transparent; color: var(--accent); font: var(--type-code) var(--mono); cursor: pointer;
  }
  .hl-refcard-open:hover { background: var(--surface-hover); }

  :global(a.hl-ref) {
    display: inline-flex; align-items: baseline; gap: 4px; padding: 0 6px; margin: 0 1px;
    border: 1px solid var(--border); background: #231f1b; color: var(--accent);
    font: 600 0.88em var(--mono); text-decoration: none; white-space: nowrap; vertical-align: baseline;
  }
  :global(a.hl-ref:hover) { border-color: var(--primary); background: var(--surface-highlight); }
  :global(a.hl-ref .hl-ref-label) { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  :global(a.hl-ref::before) {
    content: ''; align-self: center; width: 11px; height: 11px; flex: none; background-color: currentColor;
    -webkit-mask: var(--ref-icon) center / contain no-repeat; mask: var(--ref-icon) center / contain no-repeat;
  }
  :global(a.hl-ref-artifact) {
    color: var(--stage-pr);
    max-width: min(46ch, 100%);
    --ref-icon: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'><path d='M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z'/><rect x='3' y='14' width='7' height='7' rx='1'/><circle cx='17.5' cy='17.5' r='3.5'/></svg>");
  }
  :global(a.hl-ref-pr) {
    --ref-icon: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'><circle cx='18' cy='18' r='3'/><circle cx='6' cy='6' r='3'/><path d='M13 6h3a2 2 0 0 1 2 2v7'/><line x1='6' x2='6' y1='9' y2='21'/></svg>");
  }
  :global(a.hl-ref-jira) {
    color: var(--info);
    --ref-icon: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'><path d='M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z'/><path d='M13 5v2'/><path d='M13 17v2'/><path d='M13 11v2'/></svg>");
  }
  :global(a.hl-ref-task) {
    color: var(--lead-master-text);
    --ref-icon: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'><path d='m3 17 2 2 4-4'/><path d='m3 7 2 2 4-4'/><path d='M13 6h8'/><path d='M13 12h8'/><path d='M13 18h8'/></svg>");
  }
</style>
