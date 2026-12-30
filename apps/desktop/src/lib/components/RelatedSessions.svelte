<script lang="ts">
import type { SessionSummary } from '@howlness/protocol';
import { fmtTime } from '../format';
import { railRepos } from '../openspec/railRepos.svelte';
import { sessionRefName, type SessionRefName } from '../openspec/sessionRef';
import SessionRefTag from '../openspec/SessionRefTag.svelte';
import { awaitsApproval, stateMark } from '../orchestration';
import { RELATION_LABEL, RELATION_TAG, relatedInfo, type RelatedRef, type Relation } from '../related';
import { chatStore } from '../store.svelte';
const store = chatStore();
import LineList from '../ui/LineList.svelte';
import LineRow from '../ui/LineRow.svelte';
import StateMark from './StateMark.svelte';

/**
 * "Related sessions" under a reply: one line per session the reply launched, messaged, linked or mentions, drawn like
 * Next steps (`LineList`): the state mark, the name (an OpenSpec session is its stage tag and subject, as the rail
 * shows it, never its change id), what it is doing and how far it is, and at the end how it relates to this reply
 * (led by its change when that is not the change this session belongs to). A click opens it; the rest (the whole
 * title with its change, the relation, where it runs, when it was last active) is in the tooltip.
 *
 * `compact` draws the same lines with no label and no rule, for the sessions a session tool named under its call:
 * there the tool row above already says what happened.
 */
let { refs, note = 'Related sessions', compact = false }: {
  refs: Array<RelatedRef | { id: string; relation?: Relation }>; note?: string; compact?: boolean;
} = $props();

const rows = $derived(refs.map((ref) => {
  const session = store.session(ref.id);
  return { ref, session, info: session ? relatedInfo(session) : null };
}));

/** The line's name: an OpenSpec session is its stage tag and what that run is for (as the rail says it), any other its title. */
const nameOf = (session: SessionSummary): SessionRefName =>
  sessionRefName(session, { from: store.changeOfSession(store.sessionId), names: session.openspec?.change ? railRepos.names(store.sessionIndex.changeHome(session) ?? session.scopeId, session.openspec.change) : null });

/** The tooltip: everything the line leaves out. */
const tooltip = (session: SessionSummary, info: { stateLabel: string; where: string; activityAt: string }, relation?: Relation) =>
  [session.title, [info.stateLabel, relation ? RELATION_LABEL[relation] : '', info.where].filter(Boolean).join(' · '), info.activityAt ? `Last active ${fmtTime(info.activityAt)}` : ''].filter(Boolean).join('\n');

/** The line's hint: what the session is doing, and how far it is. */
const hintOf = (info: { stateLabel: string; progress: string }) => [info.stateLabel, info.progress].filter(Boolean).join(' · ');
/** The end of the line: how it relates to the reply, led by the change when it is not this session's own. */
const tagOf = (name: SessionRefName, relation?: Relation) => [name.other, relation ? RELATION_TAG[relation] : ''].filter(Boolean).join(' · ');
</script>

<LineList class="hl-related" {compact} label={note} ariaLabel={note}>
  {#each rows as { ref, session, info } (ref.id)}
    {#if session && info}
      {@const name = nameOf(session)}
      <LineRow title={name.name} hint={hintOf(info)} tag={compact ? '' : tagOf(name, ref.relation)}
        tone={info.state === 'running' || info.state === 'needs' || info.state === 'error' ? info.state : ''}
        tip={tooltip(session, info, ref.relation)} onclick={() => store.openSessionFromCard(session.scopeId, session.id)}>
        {#snippet lead()}
          <StateMark state={stateMark(session)} seed={session.id} approval={awaitsApproval(session)} />
        {/snippet}
        {#snippet badge()}<SessionRefTag {name} />{/snippet}
      </LineRow>

    {:else}
      <LineRow title={ref.id.slice(0, 8)} hint="Not available" disabled tip="This session is not available any more" />
    {/if}
  {/each}
</LineList>
