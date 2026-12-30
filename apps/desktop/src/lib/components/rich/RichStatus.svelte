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
  import MenuButton from '../../ui/MenuButton.svelte';
  import MenuItem from '../../ui/MenuItem.svelte';
  import PrCommentsModal from '../../openspec/PrCommentsModal.svelte';
  import type { GraphNext } from '../../openspec/changeGraph';
  import { statusPlan, type RepoAction } from '../../statusActions';
  import { confirmRepoAction, draftCiFix, prCode, readStageSteps, runStageStep, startTriage, triageSession, type ConfirmedRepoAction } from '../../statusActionRun.svelte';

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

  // Actions act on the current state only: the engine's ranked stage steps are read with each Latest report, and a
  // Snapshot offers none (it shows how things stood when the reply was written).
  let steps = $state<GraphNext[]>([]);
  $effect(() => {
    const at = latest?.readAt;
    const scope = scopeId;
    const name = change;
    if (view !== 'Latest' || !at || !scope || !name) {
      steps = [];
      return;
    }
    let active = true;
    // Steps of an earlier read are not offered beside a newer report while the new ranking loads.
    steps = [];
    void readStageSteps(scope, name)
      .then((value) => { if (active) steps = value.steps; })
      .catch(() => { if (active) steps = []; });
    return () => { active = false; };
  });

  const plan = $derived(report && card && scopeId && change && !(failed && view === 'Latest') ? statusPlan({ view, report, source: card.attention?.source, steps }) : null);
  let busy = $state<string | null>(null);
  let picking = $state<ConfirmedRepoAction | null>(null);

  async function act(key: string, work: (scope: string, name: string) => Promise<void>) {
    if (busy || !scopeId || !change) return;
    busy = key;
    try {
      await work(scopeId, change);
    } catch (error) {
      store.toast('error', error instanceof Error ? error.message : String(error));
    } finally {
      busy = null;
    }
  }

  function onRepo(action: RepoAction) {
    void act(action.key, async (scope, name) => {
      const started = action.kind === 'triage' ? triageSession(scope, name, action.key) : null;
      if (started) {
        await store.openSession(scope, started);
        return;
      }
      const confirmed = await confirmRepoAction(scope, name, action, (fresh) => { if (view === 'Latest') latest = fresh; });
      if (!confirmed) return;
      if (confirmed.action.kind === 'fix_ci') draftCiFix(scope, name, confirmed);
      else picking = confirmed;
    });
  }

  function onTriage(ids: string[]) {
    const confirmed = picking;
    if (!confirmed) return;
    void act('triage-run', async (scope, name) => {
      await startTriage(scope, name, confirmed, ids);
      picking = null;
    });
  }

  const onStep = (step: GraphNext) => void act('step:' + step.label, (scope, name) => runStageStep(scope, name, step));
  const canRun = (step: GraphNext) => !!(step.stage || step.runsChecks || step.running);
  const repoLabel = (action: RepoAction, lead: boolean) => {
    if (action.kind === 'triage' && scopeId && change && triageSession(scopeId, change, action.key)) return 'Open triage';
    if (!lead) return action.label;
    return action.kind === 'fix_ci' ? `Fix CI in ${action.repo}` : `Triage comments in ${action.repo}`;
  };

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
          <div class="st-grow"><strong>Needs attention · {card.attention.text}</strong>
            <div>{report.headline.tone === 'ok' ? report.label : report.headline.text}</div>
          </div>
          {#if plan?.primary?.type === 'repo'}
            {@render repoButton(plan.primary.action, true)}
          {:else if plan?.primary?.type === 'stage'}
            {@render stepButton(plan.primary.step, 'primary')}
          {/if}
        </div>
      {/if}
      {#if view === 'Snapshot'}
        <div class="st-acts">
          <span>Snapshot from the reply. Actions use the current status.</span>
          <Button size="sm" onclick={() => (view = 'Latest')}>Show latest</Button>
        </div>
      {:else if plan && (plan.lead || plan.menu.length)}
        <div class="st-acts" role="group" aria-label="Next steps for this change">
          {#if plan.lead}{@render stepButton(plan.lead, 'default')}{/if}
          {#if plan.menu.length}
            <MenuButton label="Other steps for this change" text="Other steps" quiet={false} disabled={!!busy}>
              {#snippet children()}
                {#each plan.menu as step (step.label)}
                  <MenuItem immediate disabled={!canRun(step)} title={step.reason || undefined} onclick={() => onStep(step)}>{step.label}</MenuItem>
                {/each}
              {/snippet}
            </MenuButton>
          {/if}
        </div>
      {/if}
      {#if report.tasks}
        <div class="st-line"><strong>{report.tasks.done} of {report.tasks.total} tasks done</strong><span>{report.tasks.total - report.tasks.done} left</span></div>
        <div class="st-bar"><div style:width={100 * report.tasks.done / (report.tasks.total || 1) + '%'}></div></div>
      {:else}Task progress unavailable{/if}
      <div class="st-line">
        <span class="rich-chip">Verification: {report.verification ?? 'Unavailable'}</span>
        {#if plan?.verification}{@render stepButton(plan.verification, 'quiet')}{/if}
        <span class="rich-chip">Code review: {report.codeReview ?? 'Unavailable'}</span>
        {#if plan?.codeReview}{@render stepButton(plan.codeReview, 'quiet')}{/if}
      </div>
      <strong>Pull requests</strong>
      {#each card.rows as { repo, facts, details } (repo.name)}
        {@const acts = plan?.rows[repo.name] ?? []}
        <details>
          <summary>
            {#if acts.length}
              <!-- Floated first so it sits at the right of the first line; a click on it must not fold the row. -->
              <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
              <span class="st-row-acts" role="group" aria-label={`Actions for ${repo.name}`} onclick={(event) => event.preventDefault()}>
                {#each acts as action (action.key)}{@render repoButton(action, false)}{/each}
              </span>
            {/if}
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

{#snippet repoButton(action: RepoAction, lead: boolean)}
  <Button size="sm" variant={lead ? 'primary' : 'default'} quiet={!lead} icon={action.kind === 'fix_ci' ? 'wrench' : 'scan-search'}
    busy={busy === action.key} disabled={!!busy && busy !== action.key} title={action.hint}
    aria-label={`${repoLabel(action, true)} #${action.pr}`} onclick={() => onRepo(action)}>{repoLabel(action, lead)}</Button>
{/snippet}

{#snippet stepButton(step: GraphNext, look: 'primary' | 'default' | 'quiet')}
  <Button size="sm" variant={look === 'primary' ? 'primary' : 'default'} quiet={look === 'quiet'} icon={step.running ? 'arrow-up-right' : 'play'}
    busy={busy === 'step:' + step.label} disabled={!canRun(step) || (!!busy && busy !== 'step:' + step.label)} title={step.reason || undefined}
    onclick={() => onStep(step)}>{step.label}</Button>
{/snippet}

{#if picking && picking.entry && scopeId && change}
  <PrCommentsModal label={`#${picking.action.pr} in ${picking.action.repo}`} items={picking.entry.comments?.items ?? []} loadCode={prCode(scopeId, change, picking.entry.name)}
    triage={{ busy: busy === 'triage-run', onRun: onTriage }} onClose={() => (picking = null)} />
{/if}

<style>
  .rich-status { font-size: var(--type-hint); overflow-wrap: anywhere; }
  .rich-head, .st-line, .st-acts { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .st-acts > span { flex: 1 1 auto; }
  .st-grow { flex: 1 1 auto; min-width: 0; }
  .st-row-acts { float: right; display: flex; gap: 4px; margin: -3px 0 -3px 8px; }
  time, span { color: var(--muted); }
  .st-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; padding: 8px; }
  .st-banner { display: flex; align-items: baseline; gap: 6px; color: var(--warn); background: var(--fill); padding: 6px; }
  .st-banner.bad { color: var(--error); }
  .st-banner strong + div { color: var(--text); }
  .st-bar { height: 4px; background: var(--border); }
  .st-bar div { height: 100%; background: var(--ok); }
  details { background: var(--fill); padding: 5px 8px; }
  summary { cursor: pointer; }
  summary > span { margin-left: 6px; }
  details > div { margin: 4px 0 0 14px; }
  dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 12px; margin: 4px 0; }
  dt { font-weight: 600; }
  dd { margin: 0; }
</style>
