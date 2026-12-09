<script lang="ts">
import type { LocalEnvLink, LocalEnvService, LocalEnvStatus } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import TextOverlay from './TextOverlay.svelte';
import { envAction, fetchEnv, fetchRunbook, fetchServiceLog } from './envApi';
import { onOpenSpecChanged } from './openspec.svelte';
import './parity-env.css';

/**
 * The change's local environment, right in the panel (Phase 5.2, MAI's Local
 * env section): the services `env.json` in `{env folder}` describes, probed now
 * (running, unhealthy, starting, stopped), with Start / Stop and Start all; the
 * links between them with Link / Unlink (the engine only writes git-ignored
 * files); the runbook and each service's log. Feature-branch deployments in a
 * cluster (`remote`) and their ConfigMap links are shown read-only: only an
 * agent session (the Feature env stage) changes a cluster. Hidden until the
 * Local env stage wrote something.
 */
let { scopeId, change }: { scopeId: string; change: string } = $props();

/** Services start and stop outside the app: probe again now and then. */
const POLL_MS = 10_000;

let env = $state<LocalEnvStatus | null>(null);
let error = $state<string | null>(null);
let busy = $state<string | null>(null);
let doc = $state<{ title: string; subtitle: string | null; text: string; markdown: boolean; loading: boolean; error: string | null } | null>(null);
let shown: string | null = null;
let seq = 0;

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
const visible = $derived(!!env && (env.manifest || !!env.error || env.runbook));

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

const start = (service: LocalEnvService | null) => act(`start:${service?.name ?? '*'}`, { action: 'start', service: service?.name ?? null });
const stopService = (service: LocalEnvService) => act(`stop:${service.name}`, { action: 'stop', service: service.name });
function toggle(link: LocalEnvLink) {
  const action = link.status === 'linked' ? 'unlink' : 'link';
  void act(`link:${link.id}`, { action, link: link.id, from: link.from, to: link.to }, (restart) => {
    if (restart) store.toast('info', `${action === 'link' ? 'Linked' : 'Unlinked'} ${link.from} → ${link.to}: restart ${restart} so it reads the new setting.`);
  });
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
  link.file ? `File: ${link.file}` : null,
  link.type === 'configmap' ? `ConfigMap ${link.namespace}/${link.configmap}, key ${link.key}. Only an agent session (the Feature env stage) changes it.` : null,
].filter(Boolean).join('\n');
</script>

{#if visible && env}
  <section class="os-env" aria-label="Local env">
    <div class="os-env-head">
      <span class="os-step-label">Local env</span>
      <span class="grow"></span>
      {#if env.runbook}
        <button type="button" class="ws-btn-tiny" title="How to start, stop and link the services (RUNBOOK.md)" onclick={() => void openRunbook()}>
          <Icon name="file-text" size={11} />Runbook
        </button>
      {/if}
      {#if env.canStartAll}
        <button type="button" class="ws-btn-tiny" disabled={!!busy} title="Run env.json's start command (it skips what already runs)" onclick={() => void start(null)}>
          {#if busy === 'start:*'}<Spinner size={10} />{:else}<Icon name="play" size={11} />{/if}Start all
        </button>
      {/if}
    </div>
    {#if env.error}
      <div class="os-banner err small" role="alert">{env.error}</div>
    {/if}
    {#if local.length}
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
    {#if remote.length}
      <div class="os-env-sub">Feature deployment</div>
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
    {#if env.links.length}
      <div class="os-env-sub">Links</div>
      <ul class="os-env-list" aria-label="Links">
        {#each env.links as link (link.id)}
          <li class="os-env-link" title={linkTip(link)}>
            <Icon name={link.type === 'configmap' ? 'globe' : 'link-2'} size={11} />
            <span class="os-env-name">{link.from} → {link.to}</span>
            <span class={`os-env-state ${link.status === 'linked' ? 'running' : link.status === 'unlinked' ? 'stopped' : 'unknown'}`}>
              {link.status === 'linked' ? 'linked' : link.status === 'unlinked' ? 'not linked' : 'unknown'}
            </span>
            <span class="grow"></span>
            {#if link.canToggle && (link.status !== 'linked' || link.canUnlink)}
              <button type="button" class="ws-btn-tiny" disabled={!!busy} aria-label={`${link.status === 'linked' ? 'Unlink' : 'Link'} ${link.from} to ${link.to}`}
                title={link.status === 'linked' ? `Set ${link.key} back to ${link.unlinkValue}` : `Set ${link.key} to ${link.value}`} onclick={() => toggle(link)}>
                {#if busy === `link:${link.id}`}<Spinner size={10} />{/if}{link.status === 'linked' ? 'Unlink' : 'Link'}
              </button>
            {:else if link.type === 'configmap'}
              <span class="ws-faint small" title="A cluster setting: only an agent session (the Feature env stage) changes it">cluster</span>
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
