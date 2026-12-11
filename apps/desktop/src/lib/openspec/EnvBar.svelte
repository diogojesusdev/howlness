<script lang="ts">
import type { StageAction } from '@howlness/protocol';
import type { Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import type { ChangeEnv } from './codeState.svelte';
import EnvLines from './EnvLines.svelte';
import type { EnvGroup } from './repoGroups';
import TextOverlay from './TextOverlay.svelte';

/**
 * What is environment-wide, above the repos of the Code row: one toolbar
 * (RUNBOOK.md, Start all, and the Feature env jobs: find the deployment, read
 * the cluster settings, link two services; each job is a session started with
 * one click), the services and links that match no repo, and the env.json
 * problems. The services themselves are listed under their repo. `tabs` (the
 * Local | Feature env switch) is drawn under the toolbar: its buttons apply to
 * both environments, each behaving a little differently.
 */
let { env, other, featureEnv = null, mode = null, tabs, shortNames = new Map<string, string>() }: { env: ChangeEnv; other: EnvGroup; featureEnv?: StageAction | null; mode?: 'local' | 'feature' | null; tabs?: Snippet; shortNames?: ReadonlyMap<string, string> } = $props();

const status = $derived(env.env);
const remote = $derived(status?.services.filter((service) => service.remote) ?? []);
const clusterLinks = $derived(status?.links.filter((link) => link.type === 'configmap') ?? []);
const unchecked = $derived(clusterLinks.filter((link) => !link.hasCheck));
const featureWorking = $derived(!!featureEnv?.running);
/** What "Other services" lists in the environment on show (the same split as EnvLines). */
const remoteNames = $derived(new Set(other.services.filter((service) => service.remote).map((service) => service.name)));
const otherCount = $derived(!mode ? other.services.length + other.links.length
  : other.services.filter((service) => !!service.remote === (mode === 'feature')).length
    + other.links.filter((link) => (link.type === 'configmap' || remoteNames.has(link.from)) === (mode === 'feature')).length);

/** Read the cluster settings: the app runs the check scripts itself; the links without one are read by a session. */
function readCluster() {
  if (unchecked.length > 0) void env.session('refresh', { kind: 'refresh' });
  else void env.act('check', { action: 'check' });
}

function openPair() {
  const services = status?.services ?? [];
  if (services.length < 2) return;
  env.pair = { from: services[0]!.name, to: services[1]!.name, note: '' };
}

function startPair() {
  const pair = env.pair;
  if (!pair || pair.from === pair.to) return;
  void env.session('pair', { kind: 'link-services', from: pair.from, to: pair.to, note: pair.note.trim() || undefined });
}
</script>

{#if status}
  <section class="os-env" aria-label="Environment">
    <div class="ws-row-label os-code-label">Env{#if featureWorking} <Spinner size={9} />{/if}</div>
    <div class="os-env-head">
      {#if status.runbook && mode !== 'feature'}
        <button type="button" class="ws-btn-tiny" title="How to start, stop and link the services (RUNBOOK.md)" onclick={() => env.openRunbook()}>
          <Icon name="file-text" size={11} />Runbook
        </button>
      {/if}
      {#if status.canStartAll && mode !== 'feature'}
        <button type="button" class="ws-btn-tiny" disabled={!!env.busy} title="Run env.json's start command (it skips what already runs)" onclick={() => void env.start(null)}>
          {#if env.busy === 'start:*'}<Spinner size={10} />{:else}<Icon name="play" size={11} />{/if}Start all
        </button>
      {/if}
      {#if featureEnv && mode !== 'local'}
        <button type="button" class="ws-btn-tiny" disabled={!!env.busy || featureWorking}
          title="A Feature env session finds this change's deployment in the cluster (it only reads) and describes it in env.json"
          onclick={() => void env.session('find', { kind: 'find' })}>
          {#if env.busy === 'find'}<Spinner size={10} />{:else}<Icon name="search" size={11} />{/if}{remote.length ? 'Find again' : 'Find deployment'}
        </button>
      {/if}
      {#if clusterLinks.length > 0 && mode !== 'local'}
        <button type="button" class="ws-btn-tiny" disabled={!!env.busy || (unchecked.length > 0 && (featureWorking || !featureEnv))}
          title={unchecked.length === 0
            ? 'Run the check scripts of the cluster links now: they read the settings without a session (they only read)'
            : 'A Feature env session reads the cluster settings that have no check script, and writes a check script for each'}
          onclick={readCluster}>
          {#if env.busy === 'refresh' || env.busy === 'check'}<Spinner size={10} />{:else}<Icon name="rotate-cw" size={11} />{/if}Cluster
        </button>
      {/if}
      {#if featureEnv && status.manifest && status.services.length >= 2}
        <button type="button" class="ws-btn-tiny" aria-expanded={!!env.pair} disabled={!!env.busy || featureWorking}
          title="A Feature env session makes one service call another (local or in the cluster) and records the link in env.json"
          onclick={() => (env.pair ? (env.pair = null) : openPair())}>
          <Icon name="link-2" size={11} />Link services
        </button>
      {/if}
    </div>
    {@render tabs?.()}
    {#if env.pair}
      <div class="os-env-pair" role="group" aria-label="Link two services">
        <select aria-label="Service that calls" bind:value={env.pair.from}>
          {#each status.services as service (service.name)}<option value={service.name}>{service.name}{service.remote ? ' (cluster)' : ''}</option>{/each}
        </select>
        <span aria-hidden="true">→</span>
        <select aria-label="Service that is called" bind:value={env.pair.to}>
          {#each status.services as service (service.name)}<option value={service.name}>{service.name}{service.remote ? ' (cluster)' : ''}</option>{/each}
        </select>
        <input type="text" class="os-env-note" placeholder="Hint (optional): setting name, file…" aria-label="Hint for the session" bind:value={env.pair.note} />
        <button type="button" class="ws-btn-tiny" disabled={!!env.busy || env.pair.from === env.pair.to} onclick={startPair}>
          {#if env.busy === 'pair'}<Spinner size={10} />{/if}Start
        </button>
        <button type="button" class="ws-btn-tiny" onclick={() => (env.pair = null)}>Cancel</button>
      </div>
    {/if}
    {#if status.error}
      <div class="os-banner err small" role="alert">{status.error}</div>
    {/if}
    {#if otherCount > 0}
      <div class="os-env-sub">Other services</div>
      <EnvLines {env} group={other} {featureEnv} named {mode} {shortNames} />
    {/if}
    {#if featureEnv && !remote.length && mode !== 'local'}
      <p class="ws-faint small os-env-hint">No feature deployment recorded yet: <strong>Find deployment</strong> looks for it in the cluster (it only reads).</p>
    {/if}
    {#if status.manifest && !status.services.length && mode !== 'feature'}
      <p class="ws-faint small os-env-hint">env.json lists no services.</p>
    {/if}
  </section>
{:else if env.error}
  <div class="os-banner err small" role="alert">Environment: {env.error}</div>
{/if}

{#if env.doc}
  <TextOverlay title={env.doc.title} subtitle={env.doc.subtitle} text={env.doc.text} markdown={env.doc.markdown} loading={env.doc.loading} error={env.doc.error}
    edit={env.doc.runbook && env.doc.etag ? { etag: env.doc.etag, save: env.saveRunbook, reload: env.reloadRunbook } : null} onClose={() => (env.doc = null)} />
{/if}
