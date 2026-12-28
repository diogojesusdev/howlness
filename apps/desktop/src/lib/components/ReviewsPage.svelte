<script lang="ts">
/**
 * PR Reviews: one screen to review a pull request. The left panel goes between pull requests and their files, the
 * middle reads as one diff with everything said about a line under that line, the right panel lists the findings,
 * the comments and the conversation with the AI. The state is in `lib/review/desk.svelte.ts`.
 */
import { untrack } from 'svelte';
import { parseInternalHref } from '../internalLinks';
import { readSize, writeSize } from '../layout';
import { desk, errorText } from '../review/desk.svelte';
import { githubBlobUrl } from '../reviewLinks';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import Card from '../ui/Card.svelte';
import CollapseToggle from '../ui/CollapseToggle.svelte';
import ResizeHandle from './ResizeHandle.svelte';
import ReviewDiff from './review/ReviewDiff.svelte';
import ReviewGroupView from './review/ReviewGroupView.svelte';
import ReviewHeader from './review/ReviewHeader.svelte';
import ReviewInbox from './review/ReviewInbox.svelte';
import ReviewPanel from './review/ReviewPanel.svelte';
import ReviewStatus from './review/ReviewStatus.svelte';

const POLL_MS = 15_000;
let width = $state(readSize('reviews-rail', 270, 200, 460));
let listOpen = $state(readSize('reviews-list-hidden', 0, 0, 1) === 0);
let visible = $state(typeof document === 'undefined' || document.visibilityState !== 'hidden');
let hiddenAt: number | null = null;

const shown = $derived(store.tab === 'reviews');
const id = $derived(desk.review?.id ?? null);

/** A file named in a finding, a comment or an answer opens here: its lines in this diff, else the reviewed code on GitHub. */
function followLink(event: MouseEvent): void {
  const link = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[data-hl]');
  const file = link ? parseInternalHref(link.dataset.hl ?? '') : null;
  if (file?.kind !== 'file' || !desk.review) return;
  event.preventDefault();
  event.stopPropagation();
  if (desk.goToLine(file.path, file.from, file.to)) return;
  const url = githubBlobUrl(desk.review, desk.review.headSha, file.path, file.from, file.to);
  if (url) void openExternal(url);
}

/** N and P go to the next and the previous finding to check, unless the user is writing. */
function stepByKey(event: KeyboardEvent): void {
  const step = { n: 1, p: -1 }[event.key.toLowerCase()] as 1 | -1 | undefined;
  const target = event.target as HTMLElement | null;
  if (!step || !shown || desk.groupKey || event.ctrlKey || event.metaKey || event.altKey || !desk.openFindings.length) return;
  if (target?.closest('input:not([type="checkbox"]), textarea, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]')) return;
  event.preventDefault();
  desk.stepFinding(step);
}

function setList(open: boolean): void {
  listOpen = open;
  writeSize('reviews-list-hidden', open ? 0 : 1);
}

$effect(() => {
  if (!shown) {
    hiddenAt = Date.now();
    return;
  }
  const stale = hiddenAt !== null && Date.now() - hiddenAt >= POLL_MS;
  hiddenAt = null;
  untrack(() => {
    void store.loadReviews().catch((error) => store.toast('error', errorText(error)));
    void store.loadReviewGroups().catch(() => undefined);
    if (stale) void desk.loadThreads();
  });
});

$effect(() => {
  if (id) untrack(() => desk.open(id));
});

// A comparison that is going on is followed closely, with the reviews it starts.
const groupActive = $derived(store.reviewGroups.some((group) => group.state === 'reviewing' || group.state === 'synthesizing'));
$effect(() => {
  if (!shown || !groupActive) return;
  const timer = setInterval(() => void Promise.all([store.loadReviewGroups(), store.loadReviews()]).catch(() => undefined), 2500);
  return () => clearInterval(timer);
});

// GitHub is asked for news while the page is on screen, never behind the user's back.
$effect(() => {
  if (!id || !shown || !visible) return;
  void untrack(() => desk.poll());
  const timer = setInterval(() => void desk.poll(), POLL_MS);
  return () => clearInterval(timer);
});

// A review (or an addressed check) that is running is followed closely.
$effect(() => {
  if (!shown || (!desk.activeRun && !desk.checking)) return;
  const timer = setInterval(() => void store.loadReviews().catch(() => undefined), 2500);
  return () => clearInterval(timer);
});

// An addressed check that ended wrote its verdicts on the comments.
let wasChecking = false;
$effect(() => {
  const now = !!desk.checking;
  if (wasChecking && !now) untrack(() => void desk.loadThreads());
  wasChecking = now;
});
</script>

<svelte:window onkeydown={stepByKey} />
<svelte:document onvisibilitychange={() => (visible = document.visibilityState !== 'hidden')} />

<div class="rv" style={`--rail:${width}px`} class:rail-closed={!listOpen}>
  {#if listOpen}
    <nav class="rv-rail" aria-label="Pull requests and files">
      <ReviewInbox onCollapse={() => setList(false)} />
    </nav>
    <ResizeHandle value={width} min={200} max={460} label="Resize the reviews panel" onchange={(value) => { width = value; writeSize('reviews-rail', value); }} />
  {:else}
    <div class="rv-rail rv-rail-strip"><CollapseToggle variant="strip" side="left" collapsed label="reviews panel" title="PR Reviews" onToggle={() => setList(true)} /></div>
    <div class="ws-divider" aria-hidden="true"></div>
  {/if}
  {#if desk.groupKey}
    <ReviewGroupView />
  {:else if desk.review}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="rv-main" onclickcapture={followLink}>
      <ReviewHeader />
      <ReviewStatus />
      <div class="rv-work">
        <ReviewDiff />
        <ReviewPanel />
      </div>
    </div>
  {:else}
    <div class="hl-empty">
      <Card variant="empty">
        <h2>Review a pull request</h2>
        <p>Paste its link on the left, or pick one from a repository. The AI reads it, you decide what is worth saying, and one click sends your review to GitHub.</p>
      </Card>
    </div>
  {/if}
</div>
