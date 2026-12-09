<script lang="ts">
import type { LocalEnvLink, LocalEnvService, LocalEnvSessionInput, LocalEnvStatus, StageAction } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import TextOverlay from './TextOverlay.svelte';
import { envAction, envSession, fetchEnv, fetchRunbook, fetchServiceLog } from './envApi';
import { onOpenSpecChanged } from './openspec.svelte';
import './parity-env.css';

/**
 * The change's local environment, right in the panel (Phase 5.2, MAI's Local
 * env section): the services `env.json` in `{env folder}` describes, probed now
 * (running, unhealthy, starting, stopped), with Start / Stop and Start all; the
 * links between them with Link / Unlink (the engine only writes git-ignored
 * files); the runbook and each service's log. Two tabs, like MAI's: **Local**
 * (what runs on this machine) and **Feature env** (the change's feature-branch
 * deployment in a cluster). The cluster is only ever changed inside a Feature
 * env session, started from here with one click per job: find the deployment,
 * link or unlink a cluster setting, read the cluster settings, or make any one
 * service call any other ("Link services"). A cluster link with a check script
 * is read by the app itself. Links nobody declared are shown as "detected"
 * hints read from the code. Hidden until the Local env stage wrote something
 * (or the Feature env stage is on for this folder).
 */
let { scopeId, change, featureEnv = null }: { scopeId: string; change: string; featureEnv?: StageAction | null } = $props();

/** Services start and stop outside the app: probe again now and then. */
const POLL_MS = 10_000;

let env = $state<LocalEnvStatus | null>(null);
let error = $state<string | null>(null);
let busy = $state<string | null>(null);
let mode = $state<'local' | 'feature'>('local');
let pair = $state<{ from: string; to: string; note: string } | null>(null);
let doc = $state<{ title: string; subtitle: string | null; text: string; markdown: boolean; loading: boolean; error: string | null } | null>(null);
let shown: string | null = null;
let seq = 0;
let moded: string | null = null;

async function load(name: string): Promise<void> {
  const mine = ++seq;
  try {
    const next = await fetchEnv(scopeId, name);
    if (name !== shown || mine !== seq) return;
    env = next;
    error = null;
  } catch (failure) {
    if (name === shown && mine === seq) error = failure instanceof Error ? failure.message : String(failure);
  }
}

$effect(() => {
  const name = change;
  const id = scopeId;
  shown = name;
  env = null;
  error = null;
  pair = null;
  moded = null;
  void load(name);
  const timer = setInterval(() => { if (!document.hidden) void load(name); }, POLL_MS);
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === name) void load(name); }, 400);
  return () => {
    if (shown === name) shown = null;
    clearInterval(timer);
    stop();
  };
});

const local = $derived(env?.services.filter((service) => !service.remote) ?? []);
const remote = $derived(env?.services.filter((service) => service.remote) ?? []);
const isFeatureLink = (link: LocalEnvLink) => link.toRemote || link.type === 'configmap' || remote.some((service) => service.name.toLowerCase() === link.from.toLowerCase());
const localLinks = $derived(env?.links.filter((link) => !isFeatureLink(link)) ?? []);
const featureLinks = $derived(env?.links.filter(isFeatureLink) ?? []);
const clusterLinks = $derived(featureLinks.filter((link) => link.type === 'configmap'));
const unchecked = $derived(clusterLinks.filter((link) => !link.hasCheck));
const hasFeature = $derived(!!featureEnv || remote.length > 0 || clusterLinks.length > 0);
const featureWorking = $derived(!!featureEnv?.running);
const visible = $derived(!!env && (env.manifest || !!env.error || env.runbook || !!featureEnv));

// The tab: Local, unless this change only has a feature deployment (picked once per change; the user's pick sticks).
$effect(() => {
  if (!env || moded === change) return;
  moded = change;
  mode = local.length === 0 && (remote.length > 0 || !!featureEnv) && env.manifest ? 'feature' : 'local';
});

const shownServices = $derived(mode === 'local' ? local : remote);
const shownLinks = $derived(mode === 'local' ? localLinks : featureLinks);

async function act(key: string, input: Parameters<typeof envAction>[2], after?: (restart: string | null) => void) {
  if (busy) return;
  busy = key;
  const name = change;
  try {
    const result = await envAction(scopeId, name, input);
    seq += 1;
    if (name === shown) env = result.status;
    after?.(result.restart);
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    busy = null;
  }
}

/** A Feature env session for one job: the click is the confirmation of the change it names. */
async function session(key: string, input: LocalEnvSessionInput) {
  if (busy) return;
  busy = key;
  try {
    const started = await envSession(scopeId, change, input);
    pair = null;
    await store.openSession(scopeId, started.id);
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    busy = null;
  }
}

const start = (service: LocalEnvService | null) => act(`start:${service?.name ?? '*'}`, { action: 'start', service: service?.name ?? null });
const stopService = (service: LocalEnvService) => act(`stop:${service.name}`, { action: 'stop', service: service.name });
function toggle(link: LocalEnvLink) {
  if (typeof link.id !== 'number') return;
  const action = link.status === 'linked' ? 'unlink' : 'link';
  void act(`link:${link.id}`, { action, link: link.id, from: link.from, to: link.to }, (restart) => {
    if (restart) store.toast('info', `${action === 'link' ? 'Linked' : 'Unlinked'} ${link.from} → ${link.to}: restart ${restart} so it reads the new setting.`);
  });
}

/** A cluster setting changes only inside a session. */
function toggleCluster(link: LocalEnvLink) {
  if (typeof link.id !== 'number') return;
  const kind = link.status === 'linked' ? 'unlink' : 'link';
  void session(`cluster:${link.id}`, { kind, link: link.id, from: link.from, to: link.to });
}

/** Read the cluster settings: the app runs the check scripts itself; the links without one are read by a session. */
function readCluster() {
  if (unchecked.length > 0) void session('refresh', { kind: 'refresh' });
  else void act('check', { action: 'check' });
}

function openPair() {
  const services = env?.services ?? [];
  if (services.length < 2) return;
  const first = shownServices[0] ?? services[0]!;
  const second = services.find((service) => service.name !== first.name)!;
  pair = { from: first.name, to: second.name, note: '' };
}

function startPair() {
  if (!pair || pair.from === pair.to) return;
  void session('pair', { kind: 'link-services', from: pair.from, to: pair.to, note: pair.note.trim() || undefined });
}

async function openDoc(title: string, subtitle: string | null, markdown: boolean, read: () => Promise<{ text: string }>) {
  doc = { title, subtitle, text: '', markdown, loading: true, error: null };
  try {
    const result = await read();
    if (doc?.title === title) doc = { ...doc, text: result.text, loading: false };
  } catch (failure) {
    if (doc?.title === title) doc = { ...doc, loading: false, error: failure instanceof Error ? failure.message : String(failure) };
  }
}

const openRunbook = () => openDoc('RUNBOOK.md', change, true, () => fetchRunbook(scopeId, change));
const openLog = (service: LocalEnvService) => openDoc(`${service.name} log`, change, false, () => fetchServiceLog(scopeId, change, service.name));

const statusText: Record<LocalEnvService['status'], string> = {
  running: 'running', unhealthy: 'not healthy', starting: 'starting', stopped: 'stopped', unknown: 'unknown',
};
const linkTip = (link: LocalEnvLink) => [
  `${link.from} → ${link.to}: ${link.setting}`,
  link.detail,
  link.auto ? 'Nobody declared this link: it was read from the code, so it is a hint.' : null,
  link.file ? `File: ${link.file}` : null,
  link.type === 'configmap'
    ? `ConfigMap ${link.namespace}/${link.configmap}, key ${link.key}. ${link.hasCheck ? 'The app reads it with its check script.' : 'It was read by a Feature env session.'} Only a Feature env session changes it.`
    : null,
].filter(Boolean).join('\n');

const tabDot = (list: LocalEnvService[]): 'none' | 'some' | 'all' => {
  const up = list.filter((service) => service.status === 'running').length;
  return up === 0 ? 'none' : up === list.length ? 'all' : 'some';
};
</script>

{#if visible && env}
  <section class="os-env" aria-label="Local env">
    <div class="os-env-head">
      <span class="os-step-label">Environment</span>
      {#if hasFeature}
        <div class="os-env-tabs" role="tablist" aria-label="Environment">
          <button type="button" role="tab" class="os-env-tab" class:on={mode === 'local'} aria-selected={mode === 'local'} title="Services running on this machine" onclick={() => (mode = 'local')}>
            <span class={`os-env-tabdot ${tabDot(local)}`} aria-hidden="true"></span>Local
          </button>
          <button type="button" role="tab" class="os-env-tab" class:on={mode === 'feature'} aria-selected={mode === 'feature'} title="The feature-branch deployment of this change in the cluster" onclick={() => (mode = 'feature')}>
            <span class={`os-env-tabdot ${tabDot(remote)}`} aria-hidden="true"></span>Feature env{#if featureWorking}<Spinner size={9} />{/if}
          </button>
        </div>
      {/if}
      <span class="grow"></span>
      {#if env.runbook}
        <button type="button" class="ws-btn-tiny" title="How to start, stop and link the services (RUNBOOK.md)" onclick={() => void openRunbook()}>
          <Icon name="file-text" size={11} />Runbook
        </button>
      {/if}
      {#if mode === 'local' && env.canStartAll}
        <button type="button" class="ws-btn-tiny" disabled={!!busy} title="Run env.json's start command (it skips what already runs)" onclick={() => void start(null)}>
          {#if busy === 'start:*'}<Spinner size={10} />{:else}<Icon name="play" size={11} />{/if}Start all
        </button>
      {/if}
      {#if mode === 'feature' && featureEnv}
        <button type="button" class="ws-btn-tiny" disabled={!!busy || featureWorking}
          title="A Feature env session finds this change's deployment in the cluster (it only reads) and describes it in env.json"
          onclick={() => void session('find', { kind: 'find' })}>
          {#if busy === 'find'}<Spinner size={10} />{:else}<Icon name="search" size={11} />{/if}{remote.length ? 'Find again' : 'Find deployment'}
        </button>
      {/if}
      {#if mode === 'feature' && clusterLinks.length > 0}
        <button type="button" class="ws-btn-tiny" disabled={!!busy || (unchecked.length > 0 && (featureWorking || !featureEnv))}
          title={unchecked.length === 0
            ? 'Run the check scripts of the cluster links now: they read the settings without a session (they only read)'
            : 'A Feature env session reads the cluster settings that have no check script, and writes a check script for each'}
          onclick={readCluster}>
          {#if busy === 'refresh' || busy === 'check'}<Spinner size={10} />{:else}<Icon name="rotate-cw" size={11} />{/if}Cluster settings
        </button>
      {/if}
      {#if featureEnv && env.manifest && env.services.length >= 2}
        <button type="button" class="ws-btn-tiny" aria-expanded={!!pair} disabled={!!busy || featureWorking}
          title="A Feature env session makes one service call another (local or in the cluster) and records the link in env.json"
          onclick={() => (pair ? (pair = null) : openPair())}>
          <Icon name="link-2" size={11} />Link services
        </button>
      {/if}
    </div>
    {#if pair && env}
      <div class="os-env-pair" role="group" aria-label="Link two services">
        <select aria-label="Service that calls" bind:value={pair.from}>
          {#each env.services as service (service.name)}<option value={service.name}>{service.name}{service.remote ? ' (cluster)' : ''}</option>{/each}
        </select>
        <span aria-hidden="true">→</span>
        <select aria-label="Service that is called" bind:value={pair.to}>
          {#each env.services as service (service.name)}<option value={service.name}>{service.name}{service.remote ? ' (cluster)' : ''}</option>{/each}
        </select>
        <input type="text" class="os-env-note" placeholder="Hint (optional): setting name, file…" aria-label="Hint for the session" bind:value={pair.note} />
        <button type="button" class="ws-btn-tiny" disabled={!!busy || pair.from === pair.to} onclick={startPair}>
          {#if busy === 'pair'}<Spinner size={10} />{/if}Start
        </button>
        <button type="button" class="ws-btn-tiny" onclick={() => (pair = null)}>Cancel</button>
      </div>
    {/if}
    {#if env.error}
      <div class="os-banner err small" role="alert">{env.error}</div>
    {/if}
    {#if mode === 'local' && local.length}
      <ul class="os-env-list" aria-label="Local services">
        {#each local as service (service.name)}
          <li class="os-env-svc" data-status={service.status} title={`${service.detail}${service.repo ? `\nRepo: ${service.repo}` : ''}`}>
            <span class={`os-env-dot ${service.status}`} aria-hidden="true"></span>
            <span class="os-env-name">{service.name}</span>
            <span class={`os-env-state ${service.status}`}>{statusText[service.status]}</span>
            {#if service.port}<span class="os-env-port">:{service.port}</span>{/if}
            <span class="grow"></span>
            {#if service.url && (service.status === 'running' || service.status === 'unhealthy')}
              <a class="ws-btn-tiny ws-btn-icon" href={service.url} target="_blank" rel="noreferrer" title={`Open ${service.url}`} aria-label={`Open ${service.name}`}>
                <Icon name="external-link" size={11} />
              </a>
            {/if}
            {#if service.log}
              <button type="button" class="ws-btn-tiny ws-btn-icon" title="Show the end of its log" aria-label={`Log of ${service.name}`} onclick={() => void openLog(service)}>
                <Icon name="terminal" size={11} />
              </button>
            {/if}
            {#if service.status === 'running' || service.status === 'unhealthy' || service.status === 'starting'}
              {#if service.canStop}
                <button type="button" class="ws-btn-tiny" disabled={!!busy} aria-label={`Stop ${service.name}`}
                  title={service.stopsByPort ? `Stop what listens on port ${service.port}` : 'Run its stop command from env.json'} onclick={() => void stopService(service)}>
                  {#if busy === `stop:${service.name}`}<Spinner size={10} />{:else}<Icon name="square" size={10} />{/if}Stop
                </button>
              {/if}
            {:else if service.canStart}
              <button type="button" class="ws-btn-tiny" disabled={!!busy} aria-label={`Start ${service.name}`} title="Run its start command from env.json, in the background" onclick={() => void start(service)}>
                {#if busy === `start:${service.name}`}<Spinner size={10} />{:else}<Icon name="play" size={11} />{/if}Start
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if mode === 'feature' && remote.length}
      <ul class="os-env-list" aria-label="Remote services">
        {#each remote as service (service.name)}
          <li class="os-env-svc" data-status={service.status}
            title={`${service.detail}${service.namespace ? `\nNamespace: ${service.namespace}` : ''}${service.deployment ? `\nDeployment: ${service.deployment}` : ''}\nIn the cluster: the app only checks its address.`}>
            <span class={`os-env-dot ${service.status}`} aria-hidden="true"></span>
            <Icon name="globe" size={11} />
            <span class="os-env-name">{service.name}</span>
            <span class={`os-env-state ${service.status}`}>{statusText[service.status]}</span>
            <span class="grow"></span>
            {#if service.url}
              <a class="ws-btn-tiny ws-btn-icon" href={service.url} target="_blank" rel="noreferrer" title={`Open ${service.url}`} aria-label={`Open ${service.name}`}>
                <Icon name="external-link" size={11} />
              </a>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if mode === 'feature' && !remote.length && featureEnv}
      <p class="ws-faint small">No feature deployment recorded yet: <strong>Find deployment</strong> starts a session that looks for this change's deployment in the cluster (it only reads).</p>
    {/if}
    {#if shownLinks.length}
      <div class="os-env-sub">Links</div>
      <ul class="os-env-list" aria-label="Links">
        {#each shownLinks as link (link.id)}
          <li class="os-env-link" title={linkTip(link)}>
            <Icon name={link.type === 'configmap' ? 'globe' : 'link-2'} size={11} />
            <span class="os-env-name">{link.from} → {link.to}</span>
            <span class={`os-env-state ${link.status === 'linked' ? 'running' : link.status === 'unlinked' ? 'stopped' : 'unknown'}`}>
              {link.status === 'linked' ? 'linked' : link.status === 'unlinked' ? 'not linked' : 'unknown'}
            </span>
            {#if link.auto}<span class="os-env-chip" title="Read from the code: a hint, not declared in env.json">detected</span>{/if}
            {#if link.hasCheck}<span class="os-env-chip" class:warn={link.checkFailed} title={link.checkFailed ? 'The check script failed: showing the last recorded reading' : 'The app reads this with its check script'}>{link.checkFailed ? 'check failed' : 'live'}</span>{/if}
            <span class="grow"></span>
            {#if link.canToggle && (link.status !== 'linked' || link.canUnlink)}
              <button type="button" class="ws-btn-tiny" disabled={!!busy} aria-label={`${link.status === 'linked' ? 'Unlink' : 'Link'} ${link.from} to ${link.to}`}
                title={link.status === 'linked' ? `Set ${link.key} back to ${link.unlinkValue}` : `Set ${link.key} to ${link.value}`} onclick={() => toggle(link)}>
                {#if busy === `link:${link.id}`}<Spinner size={10} />{/if}{link.status === 'linked' ? 'Unlink' : 'Link'}
              </button>
            {:else if link.type === 'configmap' && featureEnv && (link.status !== 'linked' || link.canUnlink)}
              <button type="button" class="ws-btn-tiny" disabled={!!busy || featureWorking} aria-label={`${link.status === 'linked' ? 'Unlink' : 'Link'} ${link.from} to ${link.to} in the cluster`}
                title={`A Feature env session sets ${link.key} of ${link.namespace}/${link.configmap} to ${link.status === 'linked' ? link.unlinkValue : link.value} and restarts what reads it. Starting it is your confirmation of exactly that change.`}
                onclick={() => toggleCluster(link)}>
                {#if busy === `cluster:${link.id}`}<Spinner size={10} />{/if}{link.status === 'linked' ? 'Unlink' : 'Link'}
              </button>
            {:else if link.type === 'configmap'}
              <span class="ws-faint small" title="A cluster setting: only a Feature env session changes it (the stage is off for this folder)">cluster</span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if env.manifest && !env.services.length}
      <p class="ws-faint small">env.json lists no services.</p>
    {/if}
  </section>
{:else if error}
  <div class="os-banner err small" role="alert">Local env: {error}</div>
{/if}

{#if doc}
  <TextOverlay title={doc.title} subtitle={doc.subtitle} text={doc.text} markdown={doc.markdown} loading={doc.loading} error={doc.error} onClose={() => (doc = null)} />
{/if}
