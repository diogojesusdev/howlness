<script lang="ts">
import { fmtTime } from '../format';
import { RELATION_LABEL, relatedInfo, type RelatedRef, type Relation } from '../related';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import StateMark from './StateMark.svelte';

/**
 * "Related sessions" under a reply: a button per session the reply launched, messaged, linked or mentions.
 * A click opens it; the button shows what is useful at a glance (state, model, branch or change, progress,
 * last activity, and the last result once it finished).
 */
let { refs, note = 'Related sessions' }: { refs: Array<RelatedRef | { id: string; relation?: Relation }>; note?: string } = $props();

const rows = $derived(refs.map((ref) => {
  const session = store.session(ref.id);
  return { ref, session, info: session ? relatedInfo(session) : null };
}));
</script>

<div class="hl-related" role="group" aria-label={note}>
  <span class="hl-related-label">{note}</span>
  <div class="hl-related-list">
    {#each rows as { ref, session, info } (ref.id)}
      {#if session && info}
        <button type="button" class="hl-rel-card" class:needs={info.state === 'needs'} class:failed={info.state === 'error'}
          title={`${session.title}\n${info.result || info.stateLabel}`} onclick={() => store.openSession(session.scopeId, session.id)}>
          <span class="hl-rel-head">
            <StateMark state={info.state === 'error' ? 'failed' : info.state === 'idle' ? '' : info.state} />
            {#if session.emoji}<span aria-hidden="true">{session.emoji}</span>{/if}
            <span class="hl-rel-title">{session.title || 'Untitled session'}</span>
            <Icon name="arrow-up-right" size={12} />
          </span>
          <span class="hl-rel-meta">
            <span class={`hl-rel-state ${info.state}`}>{info.stateLabel}</span>
            {#if ref.relation}<span>{RELATION_LABEL[ref.relation]}</span>{/if}
            {#if info.engine}<span>{info.engine}</span>{/if}
            {#if info.where}<span class="hl-rel-where"><Icon name="git-branch" size={10} />{info.where}</span>{/if}
            {#if info.progress}<span>{info.progress}</span>{/if}
            <span class="hl-rel-time">{fmtTime(info.activityAt)}</span>
          </span>
          {#if info.result}<span class="hl-rel-result">{info.result}</span>{/if}
        </button>
      {:else}
        <button type="button" class="hl-rel-card" disabled title="This session is not available any more">
          <span class="hl-rel-head"><span class="hl-rel-title">{ref.id.slice(0, 8)}</span></span>
          <span class="hl-rel-meta"><span>Not available</span></span>
        </button>
      {/if}
    {/each}
  </div>
</div>

<style>
  .hl-related { border: 1px dashed var(--border-strong); padding: 9px 11px; display: grid; gap: 7px; background: #1d1a16; }
  .hl-related-label { font: 10.5px var(--mono); text-transform: uppercase; letter-spacing: .08em; color: var(--faint); }
  .hl-related-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 7px; }
  .hl-rel-card { display: grid; gap: 3px; min-width: 0; padding: 6px 8px; border: 1px solid var(--border); background: none; color: inherit; font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
  .hl-rel-card:hover:not(:disabled) { border-color: var(--border-strong); background: rgba(240, 228, 212, 0.04); }
  .hl-rel-card.needs { border-color: rgba(217, 164, 65, 0.5); }
  .hl-rel-card.failed { border-color: rgba(200, 90, 80, 0.5); }
  .hl-rel-card:disabled { opacity: .6; cursor: default; }
  .hl-rel-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .hl-rel-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .hl-rel-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; color: var(--muted); font-size: 11px; }
  .hl-rel-meta > span + span::before { content: none; }
  .hl-rel-state.running { color: #a4c04a; }
  .hl-rel-state.needs { color: var(--warn); }
  .hl-rel-state.error { color: var(--error); }
  .hl-rel-where { display: inline-flex; align-items: center; gap: 3px; }
  .hl-rel-time { margin-left: auto; color: var(--faint); }
  .hl-rel-result { color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
