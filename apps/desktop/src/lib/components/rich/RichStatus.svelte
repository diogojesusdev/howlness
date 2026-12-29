<script lang="ts">
  import type { ChangeReport, ReportRepo } from '@howlness/protocol';
  import Loading from '../../ui/Loading.svelte';
  import Button from '../../ui/Button.svelte';
  import Segmented from '../../ui/Segmented.svelte';
  import { cachedChangeReport, rememberChangeReport } from '../../changeReportCache';
  import { statusCard } from '../../statusCard';
  import { api } from '../../api';
  import { chipHtml } from '../../chips';
  import { parseInternalHref } from '../../internalLinks';
  import { openInternal } from '../../openInternal';
  import type { RichBlock } from '../../rich';
  import { chatStore } from '../../store.svelte';
  const store = chatStore();
  import Icon from '../Icon.svelte';
  import Spinner from '../Spinner.svelte';
  import type { ReplyTail } from '../../replyTime';
  import RichTime from './RichTime.svelte';

  let { block, snapshots = [], sessionId = null, tail = null }: { block: RichBlock; snapshots?: ChangeReport[]; sessionId?: string | null; tail?: ReplyTail | null } = $props();

  const session = $derived(sessionId ? store.session(sessionId) : null);
  const scopeId = $derived(session?.scopeId ?? store.scopeId);
  const change = $derived(block.meta.change ?? store.changeOfSession(sessionId));

  const snapshot = $derived(snapshots.find((item) => item.change === change));
  let view = $derived<'Snapshot' | 'Latest'>(snapshot ? 'Snapshot' : 'Latest');
  let latest = $state<ChangeReport | null>(null);
  const report = $derived(view === 'Snapshot' ? snapshot : latest);
  const card = $derived(report && statusCard(report));
  let refresh = $state(0);
  let loading = $state(false);
  let failed = $state<string | null>(null);

  $effect(() => {
    void refresh;
    if (view !== 'Latest') return;
    latest = null;
    if (!scopeId || !change) {
      failed = 'No change to report on. Name one with "change: <id>".';
      return;
    }
    const scope = scopeId;
    const name = change;
    if (!snapshot) latest = cachedChangeReport(scope, name);
    let active = true;
    loading = true;
    failed = null;
    void api.get<ChangeReport>('/api/scopes/' + encodeURIComponent(scopeId) + '/openspec/changes/' + encodeURIComponent(change) + '/report')
      .then((value) => {
        if (!active) return;
        rememberChangeReport(scope, name, value);
        latest = value;
      })
      .catch((error: unknown) => { if (active) failed = error instanceof Error ? error.message : String(error); })
      .finally(() => { if (active) loading = false; });
    return () => { active = false; };
  });

  const jiraBase = $derived(store.app?.settings.jiraBaseUrl ?? null);

  function prChip(repo: ReportRepo): string {
    const pr = repo.pr;
    if (!pr || !repo.repo) return '';
    return chipHtml({ kind: 'pr', host: repo.host, repo: repo.repo, number: pr.number }, `#${pr.number}`, { change, jiraBase }, pr.title);
  }

  function onLink(event: MouseEvent) {
    const link = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[data-hl]');
    const target = link ? parseInternalHref(link.dataset.hl ?? '') : null;
    if (!target) return;
    event.preventDefault();
    openInternal(target);
  }

  const labels = [['done', 'Done'], ['waiting', 'Waiting for you'], ['next', 'Next']] as const;
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="rich rich-status" data-testid="rich-status" onclick={onLink}>
  <div class="rich-head">
    <Icon name="list-checks" size={13} />
    <span class="rich-title">{report?.title ?? change ?? 'Status'}</span>
    {#if report}<time datetime={report.readAt}>{view} · {new Date(report.readAt).toLocaleString()}</time>{/if}
    <Segmented size="sm" label="Status date" value={view} onchange={(next) => view = next}
      options={[{ value: 'Snapshot', label: 'Snapshot', disabled: !snapshot, title: !snapshot ? 'No snapshot was saved with this reply' : undefined }, { value: 'Latest', label: 'Latest' }]} />
    {#if view === 'Latest'}
      <Button size="sm" class="rich-load" disabled={loading} onclick={() => refresh++} title="Read the status again" aria-label="Refresh status">
        {#if loading}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={12} />{/if}
      </Button>
    {/if}
    <RichTime {tail} />
  </div>
  {#if failed && view === 'Latest'}
    <div class="rich-error">{failed}</div>
  {:else if !report || !card}
    <Loading what="the status" />
  {:else}
    <div class="st-body">
      {#if card.attention}
        <div class="st-banner" class:bad={card.attention.tone === 'bad'}>
          <Icon name={card.attention.tone === 'bad' ? 'circle-x' : 'triangle-alert'} size={14} />
          <div><strong>Needs attention · {card.attention.text}</strong>
            <div>{report.headline.tone === 'ok' ? report.label : report.headline.text}</div>
          </div>
        </div>
      {/if}
      {#if report.tasks}
        <div class="st-line"><strong>{report.tasks.done} of {report.tasks.total} tasks done</strong><span>{report.tasks.total - report.tasks.done} left</span></div>
        <div class="st-bar"><div style:width={100 * report.tasks.done / (report.tasks.total || 1) + '%'}></div></div>
      {:else}Task progress unavailable{/if}
      <div class="st-line">
        <span class="rich-chip">Verification: {report.verification ?? 'Unavailable'}</span>
        <span class="rich-chip">Code review: {report.codeReview ?? 'Unavailable'}</span>
      </div>
      <strong>Pull requests</strong>
      {#each card.rows as { repo, facts, details } (repo.name)}
        <details>
          <summary>
            <b>{repo.self ? 'Specs · ' : ''}{repo.name}</b>
            {#if repo.pr}
              {#if repo.repo}{@html prChip(repo)}{:else}#{repo.pr.number}{/if}
              {repo.pr.state === 'OPEN' ? repo.pr.draft ? 'Draft' : 'Open' : repo.pr.state === 'MERGED' ? 'Merged' : 'Closed'}
            {/if}
            <span>{facts}</span>
          </summary>
          {#each details as line (line)}<div>{line}</div>{/each}
        </details>
      {/each}
      {#if labels.some(([key]) => block.meta[key])}
        {#if view === 'Latest'}<span>Agent’s interpretation at reply time</span>{/if}
        <dl>
          {#each labels as [key, label] (key)}
            <dt>{label}</dt><dd>{block.meta[key] ?? 'Not provided'}</dd>
          {/each}
        </dl>
      {/if}
      {#if card.gaps.length || !snapshot}
        <details>
          <summary>What couldn't be checked</summary>
          {#if !snapshot}<div>No snapshot was saved with this reply.</div>{/if}
          {#each card.gaps as gap, i (i)}<div>{gap}</div>{/each}
        </details>
      {/if}
    </div>
  {/if}
</div>

<style>
  .rich-status { font-size: var(--type-hint); overflow-wrap: anywhere; }
  .rich-head, .st-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  time, span { color: var(--muted); }
  .st-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; padding: 8px; }
  .st-banner { display: flex; align-items: baseline; gap: 6px; color: var(--warn); background: var(--fill); padding: 6px; }
  .st-banner.bad { color: var(--error); }
  .st-banner strong + div { color: var(--text); }
  .st-bar { height: 4px; background: var(--border); }
  .st-bar div { height: 100%; background: var(--ok); }
  details { background: var(--fill); padding: 5px 8px; }
  summary { cursor: pointer; }
  summary span { margin-left: 6px; }
  details > div { margin: 4px 0 0 14px; }
  dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 12px; margin: 4px 0; }
  dt { font-weight: 600; }
  dd { margin: 0; }
</style>
