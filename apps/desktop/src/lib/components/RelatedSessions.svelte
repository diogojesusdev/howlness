<script lang="ts">
import { fmtTime } from '../format';
import { awaitsApproval, stateMark } from '../orchestration';
import { RELATION_LABEL, relatedInfo, type RelatedRef, type Relation } from '../related';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import StateMark from './StateMark.svelte';

/**
 * "Related sessions" under a reply: a one-line chip per session the reply launched, messaged, linked or mentions, after
 * a short label on the same line. A click opens it. A chip shows the state mark, a name, and the OpenSpec stage tag
 * (an OpenSpec session is named by its change: the tag already says the stage). The state is spelled out only when
 * it needs a look (working, waiting, failed); the relation (launched, linked …), the last activity and the rest stay
 * in the tooltip, so the block takes one line of the thread instead of a card.
 *
 * `compact` draws the same row as a one-liner with no box and no label, for the sessions a session tool named under
 * its call: there the tool row above already says what happened.
 */
let { refs, note = 'Related sessions', compact = false }: {
  refs: Array<RelatedRef | { id: string; relation?: Relation }>; note?: string; compact?: boolean;
} = $props();

const rows = $derived(refs.map((ref) => {
  const session = store.session(ref.id);
  return { ref, session, info: session ? relatedInfo(session) : null };
}));

/** The chip's name: an OpenSpec session shows its change (the stage tag next to it says the rest), any other its title. */
const nameOf = (session: { title: string; openspec?: { change: string; stage: string | null } | null }) =>
  (session.openspec?.stage ? session.openspec.change : session.title) || 'Untitled session';

/** The tooltip: everything the chip leaves out. */
const tooltip = (title: string, info: { stateLabel: string; where: string; activityAt: string }, relation?: Relation) =>
  [title, [info.stateLabel, relation ? RELATION_LABEL[relation] : '', info.where].filter(Boolean).join(' · '), info.activityAt ? `Last active ${fmtTime(info.activityAt)}` : ''].filter(Boolean).join('\n');

/** The short label before the chips: the default heading is just "Related". */
const label = $derived(note === 'Related sessions' ? 'Related' : note);
</script>

<div class="hl-related" class:compact role="group" aria-label={note}>
  {#if !compact}<span class="hl-related-label" title={note}>{label}</span>{/if}
  <div class="hl-related-list">
    {#each rows as { ref, session, info } (ref.id)}
      {#if session && info}
        <button type="button" class="hl-rel-card" class:needs={info.state === 'needs'} class:failed={info.state === 'error'}
          title={tooltip(session.title, info, ref.relation)} onclick={() => store.openSession(session.scopeId, session.id)}>
          <span class="hl-rel-head">
            <StateMark state={stateMark(session)} seed={session.id} approval={awaitsApproval(session)} />
            {#if session.emoji && !info.stage}<span aria-hidden="true">{session.emoji}</span>{/if}
            <span class="hl-rel-title">{nameOf(session)}</span>
            {#if compact || info.state === 'running' || info.state === 'needs' || info.state === 'error'}
              <span class={`hl-rel-state ${info.state}`}>{info.stateLabel}</span>
            {/if}
            {#if !compact && info.progress}<span class="hl-rel-progress">{info.progress}</span>{/if}
            {#if !compact && info.stage}<span class="hl-rel-stage" title={`OpenSpec stage ${info.stage}`}>{info.stage}</span>{/if}
            <Icon name="arrow-up-right" size={11} />
          </span>
        </button>
      {:else}
        <button type="button" class="hl-rel-card" disabled title="This session is not available any more">
          <span class="hl-rel-head"><span class="hl-rel-title">{ref.id.slice(0, 8)}</span><span class="hl-rel-state">Not available</span></span>
        </button>
      {/if}
    {/each}
  </div>
</div>

<style>
  /* One line: the label, then a chip per session, wrapping only when there are many. No box around them. */
  .hl-related { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; padding: 1px 0; }
  .hl-related-label { flex: none; font: 10.5px var(--mono); text-transform: uppercase; letter-spacing: .08em; color: var(--faint); }
  .hl-related-list { display: flex; flex-wrap: wrap; gap: 4px; min-width: 0; }
  .hl-rel-card { display: block; min-width: 0; max-width: 100%; padding: 2px 7px; border: 1px solid var(--border); background: none; color: inherit; font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
  .hl-rel-card:hover:not(:disabled) { border-color: var(--border-strong); background: color-mix(in srgb, var(--text-bright) 4%, transparent); }
  .hl-rel-card.needs { border-color: color-mix(in srgb, var(--primary) 50%, transparent); }
  .hl-rel-card.failed { border-color: color-mix(in srgb, var(--error) 50%, transparent); }
  .hl-rel-card:disabled { opacity: .6; cursor: default; }
  .hl-rel-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .hl-rel-title { min-width: 0; max-width: 26ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .hl-rel-stage { flex: none; padding: 0 4px; border: 1px solid var(--border-strong); color: var(--info); font: 9.5px var(--mono); line-height: 14px; text-transform: uppercase; white-space: nowrap; }
  .hl-rel-state, .hl-rel-progress { flex: none; color: var(--muted); font-size: 11px; white-space: nowrap; }
  .hl-rel-state.running { color: var(--running); }
  .hl-rel-state.needs { color: var(--warn); }
  .hl-rel-state.error { color: var(--error); }
  /* Under a session tool's call: one line per session, no box, no label — the tool row above is the label. */
  .hl-related.compact { display: block; padding: 0; }
  .hl-related.compact .hl-related-list { display: grid; grid-template-columns: 1fr; gap: 0; }
  .hl-related.compact .hl-rel-card { padding: 1px 2px; border: 0; font-size: 11.5px; }
  .hl-related.compact .hl-rel-card:hover:not(:disabled) { background: color-mix(in srgb, var(--text-bright) 5%, transparent); }
  .hl-related.compact .hl-rel-card.needs, .hl-related.compact .hl-rel-card.failed { border: 0; }
  .hl-related.compact .hl-rel-title { max-width: none; font-weight: 400; color: var(--muted); }
</style>
