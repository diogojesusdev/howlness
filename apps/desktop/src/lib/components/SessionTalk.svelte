<script lang="ts">
/**
 * Two sessions talking, in the log of one of them (ADR-0068): what was said, the answer that came back, and how long it
 * took. The names open the other session; the words open in full in place.
 */
import type { Snippet } from 'svelte';
import type { SessionSummary, TimelineItem } from '@howlness/protocol';
import { firstWords } from '../agentLanes';
import { railRepos } from '../openspec/railRepos.svelte';
import SessionRefTag from '../openspec/SessionRefTag.svelte';
import { sessionRefName, type SessionRefName } from '../openspec/sessionRef';
import type { Talk } from '../chapters';
import { runFolds } from '../foldState.svelte';
import { fmtDuration } from '../format';
import type { NotificationGroup } from '../notifications';
import { leadOfMessage } from '../messageFrom';
import { isCommand, newsKind, newsText, newsVerb, talkOut, type TalkAnswer } from '../sessionTalk';
import { chatStore } from '../store.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import Term from './Term.svelte';

const store = chatStore();
type UserItem = Extract<TimelineItem, { kind: 'user' }>;
let { talk, answer, heard, group, nested = false, open: openIn, onToggle, row, more }: {
  /** A message this session sent. */
  talk?: Talk;
  answer?: TalkAnswer;
  /** A message it received. */
  heard?: UserItem;
  /** The app's notifications that `heard` stands for. */
  group?: NotificationGroup;
  nested?: boolean;
  /** For `heard`: whose fold state the thread keeps. */
  open?: boolean;
  onToggle?: () => void;
  row: Snippet<[TimelineItem]>;
  /** What the opened entry shows below the words. */
  more?: Snippet;
} = $props();

const sent = $derived(talk ? talkOut(talk.item) : null);
const foldId = $derived(`talk:${talk?.id ?? ''}`);
const open = $derived(openIn ?? runFolds.isOpen(foldId, false));
const toggle = () => (onToggle ? onToggle() : runFolds.set(foldId, !open));

interface Who { id: string; name: string; emoji: string; alive: boolean; command: boolean; agent?: boolean; ref?: SessionRefName }
/** An OpenSpec session goes by its stage and subject, as the rail says it; its change shows only when it is another one. */
const refOf = (known: SessionSummary | null | undefined): SessionRefName | undefined => {
  if (!known?.openspec) return undefined;
  const change = known.openspec.change;
  return sessionRefName(known, { from: store.changeOfSession(store.sessionId), names: railRepos.names(store.sessionIndex.changeHome(known) ?? known.scopeId, change) });
};
const shown = (known: SessionSummary | null | undefined, fallback: string): Pick<Who, 'name' | 'ref'> => {
  const ref = refOf(known);
  return ref?.kind ? { name: [ref.name, ref.other].filter(Boolean).join(' · '), ref } : { name: known?.title ?? fallback };
};
const who = $derived.by((): Who[] => {
  if (sent) {
    const known = sent.to ? store.session(sent.to) : null;
    return [{ id: sent.to, ...shown(known, sent.toName), emoji: known?.emoji ?? '', alive: !!known, command: false }];
  }
  return (group?.senders ?? (heard?.sender ? [heard.sender] : [])).map((sender) => {
    if (sender.commandId) return { id: sender.commandId, name: sender.title, emoji: '', alive: store.background.some((item) => item.id === sender.commandId), command: true };
    // A sub-agent goes by the name its line in the log has, and is never called a session.
    const known = store.session(sender.sessionId);
    const agent = store.subagents.find((info) => info.childId === sender.sessionId);
    if (agent || known?.parentId) return { id: sender.sessionId, name: agent?.name ?? sender.title, emoji: '', alive: !!known, command: false, agent: true };
    return { id: sender.sessionId, ...shown(known, sender.title), emoji: known?.emoji ?? sender.emoji ?? '', alive: !!known, command: false };
  });
});
const heardLead = $derived(leadOfMessage(heard?.from, heard?.sender ? store.session(heard.sender.sessionId) : null));
const agents = $derived(who.length > 0 && who.every((entry) => entry.agent));
const target = $derived(sent?.to ? store.session(sent.to) : null);
const busy = $derived(target?.state === 'running' || target?.state === 'needs');
const waiting = $derived(!!sent?.hearsBack && !answer && busy);

let now = $state(Date.now());
$effect(() => {
  if (!waiting) return;
  now = Date.now();
  const timer = setInterval(() => (now = Date.now()), 1000);
  return () => clearInterval(timer);
});
const since = (to: number) => Math.max(0, to - Date.parse(talk?.item.at ?? ''));
const standing = $derived.by((): string => {
  if (!sent) return '';
  if (answer) return `${sent.kind === 'start' ? 'finished' : 'answered'} after ${fmtDuration(Math.max(1000, since(Date.parse(answer.at))))}`;
  if (target?.state === 'needs') return 'waits for you';
  if (sent.kind === 'start' && target) return target.state === 'running' ? 'working' : target.state === 'error' ? 'failed' : target.state === 'interrupted' ? 'interrupted' : 'done';
  return waiting ? `waiting ${fmtDuration(Math.max(1000, since(now)))}` : '';
});

const news = $derived(group?.turns.map((turn) => turn.notice.text) ?? []);
const quiet = $derived(!!group?.quiet);
const single = $derived(!group || group.count === 1);
const said = $derived(heard && !quiet && single ? (group ? newsText(heard.text) : heard.text) : '');
const foldLabel = $derived(open ? 'Fold the notifications' : 'Show the notifications and what the agent did with them');
const NAMES_MAX = 3;
function visit(entry: Who): void {
  if (entry.command) { store.pendingWork = { key: `command:${entry.id}` }; return; }
  const known = store.session(entry.id);
  if (!known) return;
  store.tab = 'workspace';
  void store.openSessionFromCard(known.scopeId, known.id);
}
</script>

{#snippet names(list: Who[])}
  {#each list as entry, index (entry.id)}{#if index > 0}{index === list.length - 1 ? ' and ' : ', '}{/if}<button type="button" class="hl-talk-who" disabled={!entry.alive}
      data-tip={entry.command ? (entry.alive ? 'Show its output' : 'Its output is no longer kept') : entry.alive ? 'Open this session' : entry.id ? 'That session no longer exists' : undefined}
      onclick={() => visit(entry)}>{#if entry.emoji}<span aria-hidden="true">{entry.emoji}</span>{/if}{#if entry.ref}<SessionRefTag name={entry.ref} />{' '}{/if}{entry.name}</button>{/each}
{/snippet}
{#snippet spoken(way: 'arrow-right' | 'arrow-left', text: string)}
  <span class="hl-talk-line" class:theirs={way === 'arrow-left'}><span class="way"><Icon name={way} size={13} /></span><span>{text}</span></span>
{/snippet}

<section class="hl-talk" class:nested class:quiet>
  <div class="hl-talk-main">
    <span class="hl-talk-mark"><Icon name={sent?.kind === 'start' ? 'plus' : group ? 'bell' : 'messages'} size={14} /></span>
    <div class="hl-talk-body">
      <div class="hl-talk-top">
        <span class="hl-talk-names">
          {#if sent}
            {#if sent.kind === 'start'}Started a new{:else if sent.kind === 'answer'}Answered the{:else if sent.toName === 'Workspace Master' && !target}Asked the{:else}{sent.hearsBack || answer ? 'Asked' : 'Wrote to'} the{/if}
            {#if sent.toName === 'Workspace Master' && !target}<Term term="Workspace Master" />{:else}<Term term="session" />{' '}{@render names(who)}{/if}
          {:else if group}
            {#if who.length > NAMES_MAX}{who.length}{' '}{#if agents}<Term term="sub-agent" text="sub-agents" />{:else}<Term term="session" text="sessions" />{/if}{:else}
              {#if who.every((entry) => entry.command)}<Term term="background command" text="Background command" />{:else if agents}<Term term="sub-agent" text={who.length === 1 ? 'Sub-agent' : 'Sub-agents'} />{:else if who.length === 1}<Term term="session" text="Session" />{/if}
              {@render names(who)}{/if}
            {newsVerb(news)}{#if quiet && news.every((text) => newsKind(text) === 'finished') && !group.running}, and nothing needed a change here{/if}
          {:else if heardLead === 'workspace-master'}Message from the <Term term="Workspace Master" />
          {:else if heardLead === 'change master'}Message from the Change Master
          {:else}Message from the {#if agents}<Term term="sub-agent" />{:else}<Term term="session" />{/if}{' '}{@render names(who)}{/if}
        </span>
        {#if standing}<span class="hl-talk-state" class:needs={target?.state === 'needs' && !answer}>{standing}</span>{/if}
        {#if quiet}
          <button type="button" class="hl-talk-more" aria-expanded={open} aria-label={foldLabel} onclick={toggle}>
            <Icon name={open ? 'chevron-down' : 'chevron-right'} size={13} /></button>
        {/if}
      </div>
      {#if !quiet}
        <button type="button" class="hl-talk-words" aria-expanded={open} aria-label={group ? foldLabel : open ? 'Fold the message' : 'Show the whole message'} onclick={toggle}>
          {#if sent}
            {@render spoken('arrow-right', firstWords(sent.text))}
            {#if answer}{@render spoken('arrow-left', firstWords(answer.text))}
            {:else if sent.kind === 'start' && busy}
              <span class="hl-talk-line"><span class="way"><Icon name="arrow-left" size={13} /></span><i>It runs on its own, in the sidebar.{sent.hearsBack ? ' This session is told when it finishes.' : ''}</i></span>
            {:else if waiting}
              <span class="hl-talk-line"><span class="way"><Icon name="arrow-left" size={13} /></span><i>No answer yet. This session is told when it comes.</i></span>
            {/if}
          {:else if said}{@render spoken('arrow-left', firstWords(said))}
          {:else}<span class="hl-talk-line"><span class="way"></span><i>{single ? 'Show the message' : `Show the ${group?.count} messages`}</i></span>{/if}
        </button>
      {/if}
      {#if talk?.found}<div class="hl-talk-found" data-find-id={talk.foundFrom}>{talk.found}</div>{/if}
    </div>
  </div>
  {#if open}
    <div class="hl-talk-full">
      {#if sent}
        <div class="hl-talk-side">Sent</div><Markdown text={sent.text} history agentLinks />
        {#if answer}<div class="hl-talk-side">Answer</div><Markdown text={answer.text} history agentLinks />{/if}
        {#if talk?.items.length}<div class="hl-talk-side">Before and after it</div>{#each talk.items as item (item.id)}{@render row(item)}{/each}{/if}
      {/if}
      {@render more?.()}
    </div>
  {/if}
</section>

<style>
  /* The same middle column as a chapter, so the log keeps one left edge. */
  .hl-talk { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, var(--prose-measure)) minmax(0, 1fr); margin-top: 8px; }
  .hl-talk.nested { display: block; margin-top: 2px; }
  .hl-talk-main { grid-column: 2; display: grid; grid-template-columns: 16px minmax(0, 1fr); gap: 0 10px; min-width: 0; color: var(--muted); font: var(--chat-agent-size)/1.45 var(--chat); }
  .hl-talk-mark { display: grid; place-items: center; height: 22px; }
  .hl-talk-body { min-width: 0; }
  .hl-talk-top { display: flex; gap: 10px; align-items: flex-start; }
  .hl-talk-names { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .hl-talk.quiet .hl-talk-names, .hl-talk.quiet .hl-talk-who { font-size: var(--type-control); }
  .hl-talk-state { flex: none; height: 22px; font: var(--type-hint)/1.8 var(--sans); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .hl-talk-state.needs { color: var(--warn); }
  .hl-talk-who { padding: 0; border: 0; background: none; color: var(--text); font: 600 var(--chat-agent-size)/1.45 var(--chat); text-align: left; cursor: pointer; }
  .hl-talk-who:hover:not(:disabled) { color: var(--accent); }
  .hl-talk-who:disabled { cursor: default; }
  .hl-talk-who span { margin-right: 5px; }
  .hl-talk-more, .hl-talk-words { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .hl-talk-more { flex: none; display: grid; place-items: center; width: 22px; height: 22px; }
  .hl-talk-more:hover { color: var(--text); }
  .hl-talk-words { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; width: 100%; margin-top: 2px; }
  .hl-talk-words:hover .hl-talk-line { color: var(--text); }
  .hl-talk-who:focus-visible, .hl-talk-more:focus-visible, .hl-talk-words:focus-visible { outline: 1px solid var(--primary); outline-offset: 2px; }
  .hl-talk-line { display: grid; grid-template-columns: 24px minmax(0, 1fr); overflow-wrap: anywhere; }
  .hl-talk-line.theirs { color: var(--text); }
  .hl-talk-line .way { display: flex; align-items: center; height: 22px; color: var(--muted); }
  .hl-talk-found { padding-left: 24px; overflow-wrap: anywhere; }
  /* The opened block is wider than the prose column the closed row stays in: it spans the log row, centres at the
     talk measure (a little wider than the history's output column) and clamps to the chat column when that is narrower. */
  .hl-talk-full { grid-column: 1 / -1; justify-self: center; width: min(100%, var(--talk-open-measure)); display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; margin: 6px auto 4px; padding: 8px 12px; background: var(--surface-sunken); color: var(--text); font: var(--type-control)/1.5 var(--sans); overflow-wrap: anywhere; }
  .hl-talk-full :global(.hl-prose) { font-size: var(--type-control); }
  /* Its prompt and answer read at the panel's width, not at the history's 587px paragraph cap. */
  .hl-talk-full :global(.hl-prose.hl-prose-history > :is(p, h1, h2, h3, h4, h5, h6, ul, ol, blockquote, dl, dt, dd, hr)) { max-width: 100%; }
  .hl-talk-side { color: var(--muted); font: var(--type-hint) var(--sans); }
</style>
