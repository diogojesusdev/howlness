<script lang="ts">
/**
 * One finding of the AI review, under the line it is about: what is wrong, the change it proposes, and what to do with
 * it. Once decided it folds to one line that says so and can be undone.
 */
import type { Finding } from '@howlness/protocol';
import { api } from '../../api';
import { desk } from '../../review/desk.svelte';
import { findingTitle } from '../../review/model';
import { findingComment, findingSuggestion, githubBlobUrl, newSideLines } from '../../reviewLinks';
import { openExternal } from '../../shell';
import Button from '../../ui/Button.svelte';
import Chip from '../../ui/Chip.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Menu from '../../ui/Menu.svelte';
import MenuItem from '../../ui/MenuItem.svelte';
import Icon from '../Icon.svelte';
import Markdown from '../Markdown.svelte';
import CodeLines from './CodeLines.svelte';
import CommentBox from './CommentBox.svelte';

let { finding }: { finding: Finding } = $props();

const comment = (item: Finding) => findingComment(item).trim();
const key = $derived(`f:${finding.id}`);
const standing = $derived(desk.standings.get(finding.id) ?? 'open');
const open = $derived(desk.local.open[key] ?? standing === 'open');
const draft = $derived(desk.draftOf(finding));
const editing = $derived(!!desk.editing[finding.id]);
const reworded = $derived(!!draft && draft.body.trim() !== '' && draft.body.trim() !== comment(finding));
const busy = $derived(!!desk.busy[key]);
const fresh = $derived(desk.freshnessOf(finding));
const suggestion = $derived(findingSuggestion(finding));
const first = $derived(finding.startLine ?? finding.line ?? null);
const patch = $derived(desk.files?.find((file) => file.path === finding.file)?.patch ?? '');
const replaced = $derived(finding.line && first ? newSideLines(patch, first, finding.line) ?? desk.source(finding.file)?.slice(first - 1, finding.line) ?? null : null);
const others = $derived(desk.openFindings.filter((item) => item.id !== finding.id));
/** Asked to publish this comment alone: said in place, because it cannot be taken back quietly. */
let posting = $state(false);
let menu = $state(false);
let related = $state(false);

const text = {
  get value() { return desk.textOf(finding); },
  set value(next: string) { desk.setText(finding, next); },
};

function toggle(): void { desk.local.open[key] = !open; }

function edit(): void {
  desk.local.open[key] = true;
  desk.editing[finding.id] = true;
}

function pick(action: () => void): void {
  menu = false;
  action();
}

async function undo(): Promise<void> {
  if (standing === 'dismissed') await desk.setDismissed(finding, false);
  else if (draft) await desk.removeDraft(draft);
  desk.local.open[key] = true;
}

const openCode = () => desk.act('open-code', () => api.post(`/api/reviews/${desk.review!.id}/open`, { target: 'vscode', file: finding.file, line: first, sha: desk.run?.headSha }));
</script>

<svelte:window onclick={() => (menu = false)} />

<article class={`rv-card sev-${finding.severity} is-${standing}`} class:current={desk.current === key} data-card={key} data-finding={finding.id} data-standing={standing} aria-label={`Finding: ${findingTitle(finding)}`}>
  <div class="rv-card-head">
    <button type="button" class="rv-card-title" aria-expanded={open} onclick={toggle}>
      {#if standing === 'open'}<span class="rv-sev">{finding.severity}</span>
      {:else}<Icon name={standing === 'dismissed' ? 'circle-slash' : 'circle-check'} size={13} />{/if}
      <span class="rv-card-name">{findingTitle(finding)}</span>
      {#if standing === 'added'}<span class="rv-quiet">In your review{reworded ? ', reworded' : ''}</span>
      {:else if standing === 'posted'}<span class="rv-quiet">Posted on GitHub</span>
      {:else if standing === 'dismissed'}<span class="rv-quiet">Dismissed</span>{/if}
    </button>
    {#if fresh !== 'current' && standing !== 'dismissed'}
      <Chip tone="warn" quiet title={fresh === 'invalidated' ? 'Later commits edited these lines: this may no longer apply.' : 'Later commits changed this file: the line may have moved.'}>{fresh === 'invalidated' ? 'Code changed' : 'May have moved'}</Chip>
    {/if}
    {#if !open && standing !== 'open' && desk.current === key && others.length}<Button size="sm" quiet title="The next finding to check (N)" onclick={() => desk.stepFinding(1)}>Next<Icon name="arrow-down" size={12} /></Button>{/if}
    {#if standing === 'added' || standing === 'dismissed'}<Button size="sm" quiet {busy} onclick={undo}>Undo</Button>{/if}
    <IconButton bare size="sm" icon={open ? 'chevron-up' : 'chevron-down'} label={open ? 'Fold this finding' : 'Unfold this finding'} expanded={open} onclick={toggle} />
  </div>

  {#if open}
    <div class="rv-card-body">
      {#if editing}
        <CommentBox label="Comment for the author" submit={draft ? 'Save' : 'Add to review'} {busy} bind:value={text.value}
          onsubmit={() => void desk.addFindings([finding])} oncancel={() => desk.cancelEdit(finding)} />
      {:else}
        {#if draft && reworded}
          <Markdown text={draft.body} github />
        {:else}
          <Markdown text={finding.problem} github />
          {#if finding.fix}<Markdown text={finding.fix} github />{/if}
          {#if suggestion}<CodeLines file={finding.file} removed={replaced} added={suggestion.split('\n')} {first} />{/if}
        {/if}
        {#if finding.related?.length}
          <button type="button" class="rv-more" aria-expanded={related} onclick={() => (related = !related)}>
            <Icon name={related ? 'chevron-down' : 'chevron-right'} size={12} />Related code ({finding.related.length})
          </button>
          {#if related}
            {#each finding.related as snippet, index (index)}
              <div class="rv-related">
                <span class="rv-quiet">{snippet.label ? `${snippet.label} · ` : ''}{snippet.file}{snippet.startLine ? `:${snippet.startLine}` : ''}</span>
                <CodeLines file={snippet.file} plain={snippet.code.replace(/\s+$/, '').split('\n')} first={snippet.startLine} />
              </div>
            {/each}
          {/if}
        {/if}
        {#if posting}
          <div class="rv-actions" role="group" aria-label="Post this comment now">
            <span class="rv-quiet">Publishes this comment on GitHub now, as you.</span>
            <Button size="sm" icon="send" {busy} onclick={async () => { if (await desk.postNow(finding)) posting = false; }}>Post now</Button>
            <Button size="sm" quiet onclick={() => (posting = false)}>Cancel</Button>
          </div>
        {:else}
          <div class="rv-actions">
            {#if standing === 'open'}
              <Button size="sm" class="rv-main-action" icon="message-square-plus" {busy} title="Adds this comment to your review. Nobody sees it until you submit." onclick={() => void desk.addFindings([finding])}>Add to review</Button>
            {/if}
            {#if standing === 'open' || standing === 'added'}<Button size="sm" quiet icon="pencil" onclick={edit}>Edit</Button>{/if}
            <Button size="sm" quiet icon="messages" title="Quotes this finding in the chat, for you to ask about" onclick={() => desk.askFinding(finding)}>Ask AI</Button>
            {#if standing === 'open'}<Button size="sm" quiet icon="circle-slash" title="Not worth raising: the next AI review will not repeat it" onclick={() => void desk.setDismissed(finding, true)}>Dismiss</Button>{/if}
            <span class="rv-menu-wrap">
              <IconButton bare size="sm" icon="more" label="More for this finding" expanded={menu} onclick={(event: MouseEvent) => { event.stopPropagation(); menu = !menu; }} />
              {#if menu}
                <Menu lift preferDown>
                  {#if finding.line && standing !== 'posted' && standing !== 'dismissed'}<MenuItem onclick={() => pick(() => (posting = true))}><Icon name="send" size={13} />Post on GitHub now…</MenuItem>{/if}
                  <MenuItem onclick={() => pick(openCode)}><Icon name="open-vscode" size={13} />Open in VS Code</MenuItem>
                  <MenuItem onclick={() => pick(() => { const url = githubBlobUrl(desk.review!, desk.run?.headSha, finding.file, finding.startLine, finding.line); if (url) openExternal(url); })}><Icon name="github" size={13} />Open the code on GitHub</MenuItem>
                </Menu>
              {/if}
            </span>
            <span class="grow"></span>
            {#if others.length}<Button size="sm" quiet title="The next finding to check (N)" onclick={() => desk.stepFinding(1)}>Next<Icon name="arrow-down" size={12} /></Button>{/if}
          </div>
        {/if}
      {/if}
    </div>
  {/if}
</article>
