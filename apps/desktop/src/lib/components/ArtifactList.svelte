<script lang="ts">
import type { RepoArtifact } from '@howlness/protocol';
import { isUnseen, type Seen } from '../artifactsSeen';
import { fmtTime } from '../format';
import type { IconName } from '../icons';
import Icon from './Icon.svelte';

/** The rows of an Artifacts list, newest update first; shared by the repo tab and the session panel. */
let {
  list,
  selectedId,
  seen,
  showSession = false,
  onPick,
}: {
  list: RepoArtifact[];
  selectedId: string | null;
  seen: Seen;
  /** Name the session each one came from (the repo tab lists every session's). */
  showSession?: boolean;
  onPick: (artifact: RepoArtifact) => void;
} = $props();

const KIND_ICON: Record<RepoArtifact['kind'], IconName> = { markdown: 'file-text', text: 'file-code', html: 'globe', image: 'image', file: 'file' };
</script>

<ul class="al" aria-label="Artifacts">
  {#each list as artifact (artifact.id)}
    <li>
      <button type="button" class="al-row" class:active={artifact.id === selectedId} aria-current={artifact.id === selectedId} onclick={() => onPick(artifact)}>
        <span class="al-ico" aria-hidden="true"><Icon name={KIND_ICON[artifact.kind]} size={14} /></span>
        <span class="al-main">
          <span class="al-title">{artifact.title}</span>
          {#if showSession}
            <span class="al-sum">{artifact.orphan ? 'orphan: its session was deleted' : artifact.sessionTitle ?? 'no session'}</span>
          {:else if artifact.summary}
            <span class="al-sum">{artifact.summary}</span>
          {/if}
        </span>
        <span class="al-meta">
          {#if isUnseen(artifact, seen)}<span class="al-dot" title="New or changed by an agent since you last opened it"></span>{/if}
          {#if artifact.lastEditor.by === 'user'}<span class="al-tag" title="You edited it last">you</span>{/if}
          <span title={new Date(artifact.updatedAt).toLocaleString()}>{fmtTime(artifact.updatedAt)}</span>
        </span>
      </button>
    </li>
  {/each}
</ul>

<style>
  .al { list-style: none; margin: 0; padding: 0; }
  .al-row {
    display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 9px; text-align: left; cursor: pointer;
    background: none; border: 0; border-left: 2px solid transparent; color: var(--muted); font: var(--type-hint) var(--sans);
  }
  .al-row:hover { background: color-mix(in srgb, var(--text-bright) 4%, transparent); color: var(--text); }
  .al-row.active { background: color-mix(in srgb, var(--primary) 10%, transparent); border-left-color: var(--primary); color: var(--text); }
  .al-ico { display: inline-flex; flex: none; color: var(--primary); }
  .al-main { display: grid; min-width: 0; flex: 1; gap: 1px; }
  .al-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; color: var(--text); }
  .al-sum { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--type-hint); color: var(--faint); }
  .al-meta { display: inline-flex; align-items: center; gap: 6px; flex: none; font: var(--type-micro) var(--sans); color: var(--faint); }
  .al-tag { border: 1px solid var(--border-strong); padding: 0 4px; line-height: 14px; color: var(--muted); }
  .al-dot { display: inline-block; width: 7px; height: 7px; background: var(--primary); flex: none; }
</style>
