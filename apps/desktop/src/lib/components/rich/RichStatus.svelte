<script lang="ts">
import Loading from '../../ui/Loading.svelte';
  import { untrack } from 'svelte';
import Button from '../../ui/Button.svelte';
  import type { ChangeReport, ReportFlag, ReportRepo, ReportTone } from '@howlness/protocol';
  import { api } from '../../api';
  import { cachedChangeReport, rememberChangeReport } from '../../changeReportCache';
  import { chipHtml } from '../../chips';
  import { parseInternalHref } from '../../internalLinks';
  import { openInternal } from '../../openInternal';
  import type { RichBlock } from '../../rich';
  import { chatStore } from '../../store.svelte';
const store = chatStore();
  import type { IconName } from '../../icons';
  import Icon from '../Icon.svelte';
  import Spinner from '../Spinner.svelte';
  import type { ReplyTail } from '../../replyTime';
  import RichTime from './RichTime.svelte';

  let { block, sessionId = null, tail = null }: { block: RichBlock; sessionId?: string | null; tail?: ReplyTail | null } = $props();

  const session = $derived(sessionId ? store.session(sessionId) : null);
  const scopeId = $derived(session?.scopeId ?? store.scopeId);
  const change = $derived(block.meta.change ?? store.changeOfSession(sessionId));

  // Starts from the last report for this change so a remount shows it at once; the load below refreshes it in place.
  let report = $state<ChangeReport | null>(untrack(() => cachedChangeReport(scopeId, change)));
  let loading = $state(false);
  let failed = $state<string | null>(null);

  const ICONS: Record<ReportTone, IconName> = { bad: 'circle-x', warn: 'triangle-alert', info: 'circle-dot', ok: 'circle-check' };

  async function load() {
    if (!scopeId || !change) {
      failed = 'No change to report on: name one with "change: <id>".';
      return;
    }
    const [forScope, forChange] = [scopeId, change];
    report = cachedChangeReport(forScope, forChange);
    loading = true;
    failed = null;
    try {
      const fresh = await api.get<ChangeReport>(`/api/scopes/${encodeURIComponent(forScope)}/openspec/changes/${encodeURIComponent(forChange)}/report`);
      rememberChangeReport(forScope, forChange, fresh);
      if (forScope === scopeId && forChange === change) report = fresh;
    } catch (error) {
      if (forScope === scopeId && forChange === change) failed = error instanceof Error ? error.message : String(error);
    } finally {
      if (forScope === scopeId && forChange === change) loading = false;
    }
  }

  $effect(() => {
    void scopeId; void change;
    void load();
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

  const attention = $derived(report?.repos.filter((repo) => repo.flags.length > 0) ?? []);
  const quiet = $derived(report?.repos.filter((repo) => repo.flags.length === 0) ?? []);
  const percent = $derived(report?.tasks && report.tasks.total > 0 ? Math.round((report.tasks.done / report.tasks.total) * 100) : 0);
  const flagTone = (flags: ReportFlag[]): ReportTone => flags.some((flag) => flag.tone === 'bad') ? 'bad' : flags.some((flag) => flag.tone === 'warn') ? 'warn' : flags.length ? 'info' : 'ok';
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="rich rich-status" data-testid="rich-status" onclick={onLink}>
  <div class="rich-head">
    <span class="rich-head-ico"><Icon name="list-checks" size={13} /></span>
    <span class="rich-title">{report?.title ?? change ?? 'Status'}</span>
    {#if report}<span class="rich-chip">{report.label}</span>{/if}
    <Button size="sm" class="rich-load" disabled={loading} onclick={load} title="Read the status again" aria-label="Refresh status">
      {#if loading}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={12} />{/if}
    </Button>
    <RichTime {tail} />
  </div>

  {#if failed && !report}
    <div class="rich-error">{failed}</div>
  {:else if !report}
    <Loading what="the status" />
  {:else}
    <div class="st-headline {report.headline.tone}">
      <Icon name={ICONS[report.headline.tone]} size={14} />
      <span>{report.headline.text}</span>
    </div>

    {#if report.tasks}
      <div class="st-tasks" title={`${report.tasks.done} of ${report.tasks.total} tasks done`}>
        <div class="st-bar"><div class="st-bar-fill" style={`width:${percent}%`}></div></div>
        <span class="st-count">{report.tasks.done}/{report.tasks.total} tasks</span>
      </div>
      {#if report.openSections.length}
        <div class="st-sections">
          {#each report.openSections as section (section.section)}
            <span class="st-section">{section.section} <b>{section.done}/{section.total}</b></span>
          {/each}
        </div>
      {/if}
    {/if}

    {#if report.flags.length}
      <ul class="st-flags">
        {#each report.flags as flag, index (index)}
          <li class={flag.tone}><Icon name={ICONS[flag.tone]} size={12} /><span>{flag.text}</span></li>
        {/each}
      </ul>
    {/if}

    {#each attention as repo (repo.name)}
      <div class="st-repo {flagTone(repo.flags)}">
        <div class="st-repo-head">
          <Icon name="git-branch" size={12} />
          <span class="st-repo-name">{repo.name}</span>
          {#if repo.pr}{@html prChip(repo)}{/if}
          {#if repo.pr}<span class="st-state">{repo.pr.draft ? 'draft' : repo.pr.state.toLowerCase()}</span>{/if}
        </div>
        <ul class="st-flags">
          {#each repo.flags as flag, index (index)}
            <li class={flag.tone}><Icon name={ICONS[flag.tone]} size={12} /><span>{flag.text}</span></li>
          {/each}
        </ul>
      </div>
    {/each}

    {#if quiet.length}
      <div class="st-quiet">
        <Icon name="circle-check" size={12} />
        <span>All good:</span>
        {#each quiet as repo (repo.name)}
          <span class="st-quiet-repo">{repo.name}{#if repo.pr}&nbsp;{@html prChip(repo)}{/if}</span>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .rich-status { font-size: var(--type-hint); }
  .st-note { padding: 8px; color: var(--muted); display: flex; gap: 6px; align-items: center; }
  .st-headline { display: flex; align-items: center; gap: 6px; padding: 8px; font-weight: 600; }
  .st-headline.bad, .st-flags li.bad { color: var(--error); }
  .st-headline.warn, .st-flags li.warn { color: var(--warn); }
  .st-headline.ok, .st-flags li.ok { color: var(--ok); }
  .st-headline.info, .st-flags li.info { color: var(--muted); }
  .st-tasks { display: flex; align-items: center; gap: 8px; padding: 0 8px 6px; }
  .st-bar { flex: 1; max-width: 220px; height: 5px; background: var(--border); }
  .st-bar-fill { height: 100%; background: var(--ok); }
  .st-count { font: var(--type-code) var(--mono); color: var(--muted); }
  .st-sections { display: flex; flex-wrap: wrap; gap: 4px 12px; padding: 0 8px 6px; font: var(--type-hint) var(--sans); color: var(--muted); }
  .st-sections b { color: var(--text); font-weight: 600; }
  .st-flags { list-style: none; margin: 0; padding: 0 8px 6px; display: flex; flex-direction: column; gap: 3px; }
  .st-flags li { display: flex; align-items: flex-start; gap: 6px; }
  .st-flags li :global(svg) { margin-top: 2px; flex: none; }
  .st-flags li span { color: var(--text); overflow-wrap: anywhere; }
  .st-repo { margin: 4px 8px 8px; padding: 6px 8px; border: 1px solid var(--border); border-left-width: 3px; }
  .st-repo.bad { border-left-color: var(--error); }
  .st-repo.warn { border-left-color: var(--warn); }
  .st-repo.info { border-left-color: var(--muted); }
  .st-repo-head { display: flex; align-items: center; gap: 6px; padding-bottom: 4px; }
  .st-repo-name { font: 600 var(--type-code) var(--mono); }
  .st-state { font: var(--type-hint) var(--sans); color: var(--faint); }
  .st-repo .st-flags { padding: 0; }
  .st-quiet { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; padding: 4px 8px 8px; color: var(--ok); }
  .st-quiet-repo { color: var(--muted); font: var(--type-hint) var(--sans); }
</style>
