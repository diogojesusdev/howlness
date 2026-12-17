<script lang="ts">
import type { Snippet } from 'svelte';
import { laneHue, linkId, nodeTip, STATE_WORD, TRACK_ID, type ChangeGraph, type GraphLane, type GraphNode } from './changeGraph';

/**
 * The branch-cards form of the Change graph: the shared trunk stays a short row, then every code repo is one card
 * holding its own Code row and the same eight steps in the same columns. Nothing is drawn between lanes, so the
 * repo's own row and its steps sit flush together instead of a canvas label sitting apart from the Code section.
 * Links to another branch stay pickable beneath their card; related pull requests sit under the cards.
 */
let { graph, selected, onPick, labelOf = null, code }: {
  graph: ChangeGraph;
  selected: string | null;
  onPick: (id: string) => void;
  labelOf?: ((name: string) => string) | null;
  code: Snippet<[{ lane: GraphLane; index: number }]>;
} = $props();

const laneLabel = (name: string): string => labelOf?.(name) ?? name;
const reached = (nodes: GraphNode[]) => nodes.reduce((last, item, index) => (item.state === 'todo' ? last : index), -1);
const text = (item: GraphNode) => nodeTip(item);
</script>

<div class="cbc">
  <div class="cbc-shared cbc-start" role="group" aria-label="Steps before the repo branches">
    <span class="cbc-shared-label">Change</span>
    <div class="cbc-shared-steps">
      {#each graph.start as item, index (item.id)}
        {#if index > 0}<span class="cbc-arrow" aria-hidden="true">→</span>{/if}
        <button type="button" class={`cbc-pill ${item.state}`} aria-pressed={selected === item.id}
          aria-label={text(item).replace(/\n/g, ', ')} data-tip={text(item)} onclick={() => onPick(item.id)}>
          <span class={`cbc-dot ${item.state}`} aria-hidden="true"></span>
          <span class="cbc-pill-label">{item.label}</span>
          {#if item.badge}<span class={`cbc-badge ${item.badge.tone}`} aria-hidden="true">{item.badge.text}</span>{/if}
        </button>
      {/each}
    </div>
  </div>

  {#if graph.lanes.length}
    <div class="cbc-branches">
      {#each graph.lanes as lane, index (lane.name)}
        {@const last = reached(lane.nodes)}
        <section class="cbc-card" aria-label={`${laneLabel(lane.name)} branch`} style:--lane-hue={laneHue(index)}>
          <div class="cbc-code">{@render code({ lane, index })}</div>
          <div class="cbc-steps" role="group" aria-label={`${laneLabel(lane.name)} steps`}>
            {#each lane.nodes as item, step (item.id)}
              <button type="button" class={`cbc-step ${item.state}`} class:reached={step < last} aria-pressed={selected === item.id}
                aria-label={text(item).replace(/\n/g, ', ')} data-tip={text(item)} onclick={() => onPick(item.id)}>
                {#if item.running}<span class="cbc-pulse" aria-hidden="true"></span>{/if}
                <span class={`cbc-dot ${item.state}`} aria-hidden="true"></span>
                {#if item.badge}<span class={`cbc-badge ${item.badge.tone}`} aria-hidden="true">{item.badge.text}</span>{/if}
                <span class="cbc-label">{item.label}</span>
              </button>
            {/each}
          </div>
          {#if lane.linkedTo.length}
            <div class="cbc-linkrow">
              {#each lane.linkedTo as target (target)}
                {@const id = linkId(lane.name, target)}
                <button type="button" class="cbc-linkpick" aria-pressed={selected === id}
                  data-tip={`${laneLabel(lane.name)} → ${laneLabel(target)}: linked. Pick it to unlink.`} onclick={() => onPick(id)}>
                  <span aria-hidden="true">⇄</span> Linked to {laneLabel(target)}
                </button>
              {/each}
            </div>
          {/if}
        </section>
      {/each}
    </div>
  {/if}

  {#if graph.related.length || graph.lanes.length}
    <div class="cbc-related" role="group" aria-label="Related pull requests">
      <span class="cbc-related-label">Related PRs</span>
      {#each graph.related as pr (pr.id)}
        <button type="button" class={`cbc-related-pr ${pr.state}`} aria-pressed={selected === pr.id}
          aria-label={`${pr.label}: ${STATE_WORD[pr.state]}`} data-tip={`${pr.label}: ${STATE_WORD[pr.state]}\n${pr.detail}`} onclick={() => onPick(pr.id)}>
          <span class={`cbc-dot ${pr.state}`} aria-hidden="true"></span>
          <span>{pr.label}</span>
          {#if pr.badge}<span class={`cbc-badge ${pr.badge.tone}`} aria-hidden="true">{pr.badge.text}</span>{/if}
        </button>
      {/each}
      {#if graph.lanes.length}
        <button type="button" class="cbc-track" aria-pressed={selected === TRACK_ID}
          data-tip="Track a pull request of another repo that this change waits for" onclick={() => onPick(TRACK_ID)}>+ Related PR</button>
      {/if}
    </div>
  {/if}

  <div class="cbc-shared cbc-end" role="group" aria-label="Steps after the repo branches">
    <span class="cbc-shared-label">Then</span>
    <div class="cbc-shared-steps">
      {#each graph.end as item, index (item.id)}
        {#if index > 0}<span class="cbc-arrow" aria-hidden="true">→</span>{/if}
        <button type="button" class={`cbc-pill ${item.state}`} aria-pressed={selected === item.id}
          aria-label={text(item).replace(/\n/g, ', ')} data-tip={text(item)} onclick={() => onPick(item.id)}>
          <span class={`cbc-dot ${item.state}`} aria-hidden="true"></span>
          <span class="cbc-pill-label">{item.label}</span>
          {#if item.badge}<span class={`cbc-badge ${item.badge.tone}`} aria-hidden="true">{item.badge.text}</span>{/if}
        </button>
      {/each}
    </div>
  </div>
</div>

<style>
  .cbc { display: grid; gap: 8px; min-width: 0; }
  .cbc-shared { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; min-width: 0; padding: 0 10px; }
  .cbc-shared-steps { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 3px; min-width: 0; }
  .cbc-shared-label { font-size: 0.625rem; font-weight: 600; letter-spacing: 0.03em; text-transform: uppercase; color: var(--faint); }
  .cbc-pill { display: inline-flex; align-items: center; gap: 5px; padding: 2px 4px; border: 1px solid transparent; background: transparent; color: var(--muted); font: inherit; font-size: 0.6875rem; line-height: 14px; cursor: pointer; }
  .cbc-pill:hover .cbc-pill-label { color: var(--text); }
  .cbc-pill[aria-pressed="true"] { border-color: var(--primary); }
  .cbc-pill.todo .cbc-pill-label { color: var(--faint); }
  .cbc-pill.current .cbc-pill-label { color: var(--accent); }
  .cbc-pill.stale .cbc-pill-label, .cbc-pill.needs .cbc-pill-label { color: var(--warn); }
  .cbc-pill.failed .cbc-pill-label { color: var(--error-bright); }
  .cbc-arrow { color: var(--faint); font-size: 0.6875rem; }
  .cbc-branches { display: grid; gap: 8px; min-width: 0; }
  .cbc-card { display: grid; gap: 5px; min-width: 0; container-type: inline-size; padding: 0 10px; border-left: 2px solid var(--lane-hue); }
  .cbc-code { min-width: 0; }
  .cbc-code :global(.os-repo) { border-left: 0; padding-left: 0; }
  .cbc-code :global(.os-repo-head .ws-env-repo-name) { color: var(--lane-hue); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cbc-code :global(.os-repo-state) { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* One row of eight when there is room; narrower cards fold the same steps into two rows of four (below) so no
     label is cut. The repo's Code row above it always keeps the panel's full width. */
  .cbc-steps { display: grid; grid-template-columns: repeat(8, minmax(36px, 1fr)); align-items: start; min-width: 0; overflow-x: auto; overflow-y: hidden; }
  .cbc-step { position: relative; display: flex; flex-direction: column; align-items: center; min-width: 0; min-height: 35px; padding: 0; border: 0; background: transparent; color: var(--muted); font: inherit; cursor: pointer; }
  .cbc-step::before { content: ''; position: absolute; top: 5px; left: 50%; width: 100%; height: 2px; border-top: 1.25px dashed color-mix(in srgb, var(--lane-hue) 45%, transparent); }
  .cbc-step.reached::before { border-top: 2px solid var(--lane-hue); }
  .cbc-step:last-child::before { display: none; }
  .cbc-step:focus-visible { outline: 1px solid var(--primary); outline-offset: -1px; }
  .cbc-dot { display: block; flex: none; box-sizing: border-box; width: 9px; height: 9px; border-radius: 50%; border: 1.5px solid var(--border-strong); background: var(--bg); position: relative; }
  .cbc-step .cbc-dot { margin-top: 2px; }
  .cbc-dot.done { border-color: var(--lane-hue); background: var(--lane-hue); }
  .cbc-shared .cbc-dot.done, .cbc-related .cbc-dot.done { --lane-hue: var(--primary); border-color: var(--primary); background: var(--primary); }
  .cbc-dot.current { border: 2px solid var(--accent); }
  .cbc-dot.stale { border: 1.75px dashed var(--warn); }
  .cbc-dot.failed { border-color: var(--error-bright); background: var(--error-bright); }
  .cbc-dot.needs { border: 2px solid var(--warn); background: color-mix(in srgb, var(--warn) 25%, var(--bg)); }
  .cbc-step[aria-pressed="true"] .cbc-dot { outline: 1px solid var(--primary); outline-offset: 2px; }
  .cbc-label { max-width: 100%; padding: 0 1px; font-size: 0.5625rem; line-height: 12px; text-align: center; overflow-wrap: anywhere; color: var(--muted); }
  .cbc-step:hover .cbc-label { color: var(--text); }
  .cbc-step.todo .cbc-label { color: var(--faint); }
  .cbc-step.done .cbc-label { color: var(--text); }
  .cbc-step.current .cbc-label { color: var(--accent); }
  .cbc-step.stale .cbc-label, .cbc-step.needs .cbc-label { color: var(--warn); }
  .cbc-step.failed .cbc-label { color: var(--error-bright); }
  .cbc-step[aria-pressed="true"] .cbc-label { color: var(--primary-text); }
  .cbc-badge { pointer-events: none; font-size: 0.5625rem; font-weight: 700; line-height: 11px; white-space: nowrap; }
  .cbc-step .cbc-badge { position: absolute; top: 0; left: calc(50% + 5px); }
  .cbc-pill .cbc-badge, .cbc-related-pr .cbc-badge { margin-left: 1px; }
  .cbc-badge.warn { color: var(--warn); }
  .cbc-badge.error { color: var(--error-bright); }
  .cbc-badge.accent { color: var(--accent); }
  .cbc-badge.ok { color: var(--ok); }
  .cbc-pulse { position: absolute; top: -2px; left: 50%; width: 17px; height: 17px; margin-left: -8.5px; border-radius: 50%; border: 1.5px solid var(--accent); opacity: 0; }
  @media (prefers-reduced-motion: no-preference) {
    .cbc-pulse { animation: cbc-breathe 2.4s ease-in-out infinite; }
  }
  @keyframes cbc-breathe { 0%, 100% { opacity: 0; } 50% { opacity: 0.55; } }
  .cbc-linkrow { display: flex; flex-wrap: wrap; gap: 4px 8px; padding: 0 2px; }
  .cbc-linkpick { display: inline-flex; align-items: center; gap: 4px; padding: 1px 3px; border: 1px solid transparent; background: transparent; color: var(--info); font: inherit; font-size: 0.625rem; cursor: pointer; }
  .cbc-linkpick:hover { color: var(--text); }
  .cbc-linkpick[aria-pressed="true"] { border-color: var(--primary); }
  .cbc-related { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; margin: 0 10px; padding-top: 6px; border-top: 1px solid var(--border); min-width: 0; }
  .cbc-related-label { font-size: 0.625rem; font-weight: 600; letter-spacing: 0.03em; text-transform: uppercase; color: var(--faint); }
  .cbc-related-pr { display: inline-flex; align-items: center; gap: 5px; padding: 1px 3px; border: 1px solid transparent; background: transparent; color: var(--muted); font: inherit; font-size: 0.6875rem; cursor: pointer; }
  .cbc-related-pr:hover { color: var(--text); }
  .cbc-related-pr[aria-pressed="true"], .cbc-track[aria-pressed="true"] { border-color: var(--primary); }
  .cbc-track { padding: 1px 3px; border: 1px solid transparent; background: transparent; color: var(--faint); font: inherit; font-size: 0.625rem; line-height: 14px; cursor: pointer; }
  .cbc-track:hover { color: var(--text); }
  /* A narrow pane keeps every step readable: two short rows of four, with the line continuing inside each row. */
  @container (max-width: 340px) {
    .cbc-steps { grid-template-columns: repeat(4, minmax(0, 1fr)); row-gap: 6px; overflow: visible; }
    .cbc-step:nth-child(4)::before { display: none; }
  }
</style>
