<script lang="ts">
import { fmtTime } from '../format';
import { awaitsApproval, stateMark } from '../orchestration';
import { RELATION_LABEL, RELATION_TAG, relatedInfo, type RelatedRef, type Relation } from '../related';
import { chatStore } from '../store.svelte';
const store = chatStore();
import LineList from '../ui/LineList.svelte';
import LineRow from '../ui/LineRow.svelte';
import StateMark from './StateMark.svelte';

/**
 * "Related sessions" under a reply: one line per session the reply launched, messaged, linked or mentions, drawn like
 * Next steps (`LineList`): the state mark, the name (an OpenSpec session is named by its change), what it is doing
 * and how far it is, and at the end its OpenSpec stage and how it relates to this reply. A click opens it; the rest
 * (the whole relation, where it runs, when it was last active) is in the tooltip.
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

/** The line's name: an OpenSpec session shows its change (the stage in the tag says the rest), any other its title. */
const nameOf = (session: { title: string; openspec?: { change: string; stage: string | null } | null }) =>
  (session.openspec?.stage ? session.openspec.change : session.title) || 'Untitled session';

/** The tooltip: everything the line leaves out. */
const tooltip = (title: string, info: { stateLabel: string; where: string; activityAt: string }, relation?: Relation) =>
  [title, [info.stateLabel, relation ? RELATION_LABEL[relation] : '', info.where].filter(Boolean).join(' · '), info.activityAt ? `Last active ${fmtTime(info.activityAt)}` : ''].filter(Boolean).join('\n');

/** The line's hint: what the session is doing, and how far it is. */
const hintOf = (info: { stateLabel: string; progress: string }) => [info.stateLabel, info.progress].filter(Boolean).join(' · ');
const tagOf = (info: { stage: string }, relation?: Relation) => [info.stage, relation ? RELATION_TAG[relation] : ''].filter(Boolean).join(' · ');
</script>

<LineList class="hl-related" {compact} label={note} ariaLabel={note}>
  {#each rows as { ref, session, info } (ref.id)}
    {#if session && info}
      <LineRow title={nameOf(session)} hint={hintOf(info)} tag={compact ? '' : tagOf(info, ref.relation)}
        tone={info.state === 'running' || info.state === 'needs' || info.state === 'error' ? info.state : ''}
        tip={tooltip(session.title, info, ref.relation)} onclick={() => store.openSessionFromCard(session.scopeId, session.id)}>
        {#snippet lead()}
          <StateMark state={stateMark(session)} seed={session.id} approval={awaitsApproval(session)} />
        {/snippet}
      </LineRow>
    {:else}
      <LineRow title={ref.id.slice(0, 8)} hint="Not available" disabled tip="This session is not available any more" />
    {/if}
  {/each}
</LineList>
