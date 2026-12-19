<script lang="ts">
import { liveSubagents, SUBAGENT_GROUP_LABEL, subagentToneClass, type SubagentRow } from '../subagentGroup';
import HeaderGroup from './HeaderGroup.svelte';
import Icon from './Icon.svelte';
import StateMark from './StateMark.svelte';

/**
 * Under a session's chat header, beside "Launched by this Workspace Master": the sub-agents this session spawned with
 * `task`, as the quick viewer and teleport for delegated work. A row carries the rail's state mark, the sub-agent's
 * emoji and name and one quiet line of what it is doing or how it ended; a click jumps to its card in the thread (or,
 * when that card is not in the thread, to its own session). The live ones come first and are counted on the toggle, and
 * a sub-agent a restart killed reads `interrupted` rather than vanishing.
 */
let { rows, onjump, open = $bindable(false) }: {
  /** The session's sub-agents, ordered by `subagentRows` (live first, then the ones that ended, newest first). */
  rows: SubagentRow[];
  /** Jump to a sub-agent: its card in the thread, else its own session. */
  onjump: (childId: string) => void;
  /** The group's fold state, owned by the header (it starts folded: the thread's cards are the detail). */
  open?: boolean;
} = $props();

const live = $derived(liveSubagents(rows).length);
/** The toggle counts what is happening now; with nothing live it counts what the group holds. */
const count = $derived(live || rows.length);
const title = $derived(live
  ? `${live} sub-agent${live === 1 ? '' : 's'} working or waiting for you`
  : `${rows.length} sub-agent${rows.length === 1 ? '' : 's'}, none running now`);
</script>

<HeaderGroup icon="git-fork" label={SUBAGENT_GROUP_LABEL} ariaLabel={`Sub-agents of this session: ${title}`} {count} {title} {open}
  ontoggle={() => (open = !open)} groupClass="hl-subagents">
  {#each rows as row (row.info.childId)}
    <li>
      <button type="button" class="hl-sess-row hl-subagent-row" class:needs={row.live && row.mark === 'needs'}
        data-tip={`${row.name} — ${row.line}`}
        onclick={() => onjump(row.info.childId)}>
        {#if row.mark}<StateMark state={row.mark} seed={row.info.childId} />{:else}<Icon name="git-fork" size={12} />{/if}
        {#if row.emoji}<span class="hl-sess-emoji" aria-hidden="true">{row.emoji}</span>{/if}
        <span class="hl-sess-title"><span class="hl-sess-text">{row.name}</span></span>
        <span class={`hl-sess-sub ${subagentToneClass(row.badge.tone)}`}>{row.line}</span>
      </button>
    </li>
  {/each}
</HeaderGroup>
