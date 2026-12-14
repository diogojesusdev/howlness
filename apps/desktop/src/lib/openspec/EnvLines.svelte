<script lang="ts">
import Button from '../ui/Button.svelte';
import type { LocalEnvLink, LocalEnvService, StageAction } from '@howlness/protocol';
import Icon from '../components/Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import Spinner from '../components/Spinner.svelte';
import type { ChangeEnv } from './codeState.svelte';
import type { EnvGroup } from './repoGroups';
import { shortEnvName } from './repoGroups';

/**
 * The environment of one repo, under its name in the Code row: one short line
 * per service (local or the feature deployment in the cluster) with Start /
 * Stop, its log and its address, then the links that start from those services
 * with Link / Unlink. Under a repo the service name is left out unless the repo
 * has two of a kind; under "Other services" (`named`) every line names it.
 */
let { env, group: all, featureEnv = null, named = false, mode = null, shortNames = new Map<string, string>() }: {
  env: ChangeEnv;
  group: EnvGroup;
  featureEnv?: StageAction | null;
  named?: boolean;
  /** Only this environment's rows ('local' or 'feature'); null shows both. */
  mode?: 'local' | 'feature' | null;
  shortNames?: ReadonlyMap<string, string>;
} = $props();

const remoteNames = $derived(new Set(all.services.filter((service) => service.remote).map((service) => service.name)));
/** A link shows with the environment it starts from; a cluster setting always belongs to the feature env. */
const linkIsFeature = (link: LocalEnvLink) => link.type === 'configmap' || remoteNames.has(link.from);
const group = $derived(mode ? {
  ...all,
  services: all.services.filter((service) => !!service.remote === (mode === 'feature')),
  links: all.links.filter((link) => linkIsFeature(link) === (mode === 'feature')),
} : all);

const statusText: Record<LocalEnvService['status'], string> = {
  running: 'running', unhealthy: 'not healthy', starting: 'starting', stopped: 'stopped', unknown: 'unknown',
};

const featureWorking = $derived(!!featureEnv?.running);

/** Why the app could not read a cluster link: the chip says it in a word, its tooltip says what to do. */
const checkText = { login: 'login expired', tool: 'no kubectl', network: 'no connection', other: 'cannot read' } as const;
const checkTip = {
  login: 'Your cluster login has expired, so the state is unknown. Log in to the cluster again, then use the refresh button.',
  tool: 'kubectl was not found, so the state is unknown. Install it or add it to the PATH, then use the refresh button.',
  network: 'The cluster did not answer (VPN or network?), so the state is unknown. Check the connection, then use the refresh button.',
  other: 'The app could not read the cluster (see the details on hover): the state is unknown until it can.',
} as const;
const kindCount = $derived({
  local: group.services.filter((service) => !service.remote).length,
  feature: group.services.filter((service) => service.remote).length,
});
const showName = (service: LocalEnvService) => named || kindCount[service.remote ? 'feature' : 'local'] > 1;

const serviceTip = (service: LocalEnvService) => [
  `${service.name} (${service.remote ? 'feature env, in the cluster: the app only checks its address' : 'local'})`,
  service.detail,
  service.repo ? `Repo: ${service.repo}` : null,
  service.namespace ? `Namespace: ${service.namespace}` : null,
  service.deployment ? `Deployment: ${service.deployment}` : null,
].filter(Boolean).join('\n');

const linkTip = (link: LocalEnvLink) => [
  `${link.from} → ${link.to}: ${link.setting}`,
  link.detail,
  link.auto ? 'Nobody declared this link: it was read from the code, so it is a hint.' : null,
  link.file ? `File: ${link.file}` : null,
  link.type === 'configmap'
    ? `ConfigMap ${link.namespace}/${link.configmap}, key ${link.key}. ${link.hasCheck ? 'The app reads it from the cluster (read-only), including the value the running pods have.' : 'It was read by a Feature env session.'} Only a Feature env session changes it.`
    : null,
].filter(Boolean).join('\n');
</script>

{#if group.services.length || group.links.length}
  <ul class="os-env-list os-repo-env" aria-label={named ? 'Other services' : 'Environment'}>
    {#each group.services as service (service.name)}
      {@const live = service.status === 'running' || service.status === 'unhealthy' || service.status === 'starting'}
      <li class="os-env-svc" data-service={service.name} data-status={service.status} title={serviceTip(service)}>
        <span class={`os-env-dot ${service.status}`} aria-hidden="true"></span>
        {#if !mode}
          <span class="os-env-kind" class:feature={service.remote}>
            {#if service.remote}<Icon name="globe" size={10} />feature{:else}local{/if}
          </span>
        {/if}
        {#if showName(service)}<span class="os-env-name">{shortEnvName(service.name, shortNames)}</span>{/if}
        <span class={`os-env-state ${service.status}`}>{statusText[service.status]}</span>
        {#if service.port}<span class="os-env-port">:{service.port}</span>{/if}
        <span class="grow"></span>
        {#if service.url && (service.remote || service.status === 'running' || service.status === 'unhealthy')}
          <IconButton icon="external-link" href={service.url} target="_blank" rel="noreferrer" label={`Open ${service.url}`} />
        {/if}
        {#if service.log}
          <IconButton icon="terminal" label="Show the end of its log" onclick={() => env.openLog(service)} />
        {/if}
        {#if !service.remote}
          {#if live}
            {#if service.canStop}
              <IconButton icon="square" label={service.stopsByPort ? `Stop what listens on port ${service.port}` : 'Run its stop command from env.json'} disabled={!!env.busy} busy={env.busy === `stop:${service.name}`} onclick={() => void env.stop(service)} />
            {/if}
          {:else if service.canStart}
            <IconButton icon="play" label="Run its start command from env.json, in the background" disabled={!!env.busy} busy={env.busy === `start:${service.name}`} onclick={() => void env.start(service)} />
          {/if}
        {/if}
      </li>
    {/each}
    {#each group.links as link (link.id)}
      <li class="os-env-link" data-link={`${link.from} → ${link.to}`} title={linkTip(link)}>
        <Icon name={link.type === 'configmap' ? 'globe' : 'link-2'} size={11} />
        <span class="os-env-name">{named ? `${shortEnvName(link.from, shortNames)} → ${shortEnvName(link.to, shortNames)}` : `→ ${shortEnvName(link.to, shortNames)}`}</span>
        <span class={`os-env-state ${link.status === 'linked' ? 'running' : link.status === 'unlinked' ? 'stopped' : 'unknown'}`}>
          {link.status === 'linked' ? 'linked' : link.status === 'unlinked' ? 'not linked' : 'unknown'}
        </span>
        {#if link.auto}<span class="os-env-chip" title="Read from the code: a hint, not declared in env.json">detected</span>{/if}
        {#if link.hasCheck}
          <span class="os-env-chip" class:warn={link.checkFailed} title={link.checkFailed ? checkTip[link.checkIssue ?? 'other'] : 'The app reads this from the cluster itself'}>{link.checkFailed ? checkText[link.checkIssue ?? 'other'] : 'live'}</span>
          <IconButton icon="rotate-cw" bare class="os-env-retry" label={link.checkFailed ? 'Try reading the cluster again' : 'Read the cluster again'} disabled={!!env.busy && env.busy !== 'check'} busy={env.busy === 'check'} onclick={() => void env.act('check', { action: 'check' })} />
        {/if}
        {#if link.canToggle && (link.status !== 'linked' || link.canUnlink)}
          <Button size="sm" disabled={!!env.busy} aria-label={`${link.status === 'linked' ? 'Unlink' : 'Link'} ${link.from} to ${link.to}`} title={link.status === 'linked' ? `Set ${link.key} back to ${link.unlinkValue}` : `Set ${link.key} to ${link.value}`} onclick={() => env.toggle(link)}>
            {#if env.busy === `link:${link.id}`}<Spinner size={10} />{/if}{link.status === 'linked' ? 'Unlink' : 'Link'}
          </Button>
        {:else if link.type === 'configmap' && featureEnv && (link.status !== 'linked' || link.canUnlink)}
          <Button size="sm" disabled={!!env.busy || featureWorking} aria-label={`${link.status === 'linked' ? 'Unlink' : 'Link'} ${link.from} to ${link.to} in the cluster`} title={`A Feature env session sets ${link.key} of ${link.namespace}/${link.configmap} to ${link.status === 'linked' ? link.unlinkValue : link.value} and restarts what reads it. Starting it is your confirmation of exactly that change.`} onclick={() => env.toggleCluster(link)}>
            {#if env.busy === `cluster:${link.id}`}<Spinner size={10} />{/if}{link.status === 'linked' ? 'Unlink' : 'Link'}
          </Button>
        {:else if link.type === 'configmap'}
          <span class="ws-faint small" title="A cluster setting: only a Feature env session changes it (the stage is off for this folder)">cluster</span>
        {/if}
      </li>
    {/each}
  </ul>
{/if}
