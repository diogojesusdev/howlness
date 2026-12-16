<script lang="ts">
import type { LocalEnvLink, LocalEnvService, StageAction } from '@howlness/protocol';
import Icon from '../components/Icon.svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import Spinner from '../components/Spinner.svelte';
import Popover from '../ui/Popover.svelte';
import Tab from '../ui/Tab.svelte';
import { clusterKey, type ChangeEnv } from './codeState.svelte';
import ClusterLinkControl from './ClusterLinkControl.svelte';
import { linkRows, type LinkRow, type LinkTarget } from './linkChoices';
import type { EnvGroup } from './repoGroups';
import { shortEnvName } from './repoGroups';

/**
 * The environment of one repo, under its name in the Code row: one line per
 * service (local or the feature deployment in the cluster) with its state, its
 * address and Start / Stop and its log, then the links that start from those
 * services with an icon to link or unlink them. Every row is a line of its own:
 * the services used to sit inline on the repo's own line, where a repo with two
 * of them turned that line into a strip of eight glyphs.
 */
let { env, group: all, featureEnv = null, named = false, nameServices = false, mode = null, shortNames = new Map<string, string>(), part = 'all' }: {
  env: ChangeEnv;
  group: EnvGroup;
  featureEnv?: StageAction | null;
  named?: boolean;
  /** Each service names itself even when it is the only one of its kind (a repo's own list, where the repo line names the repo, not the service). */
  nameServices?: boolean;
  /** 'services' draws only the services (under the repo's own line); 'links' only the links under them; 'all' both (Other services). */
  part?: 'all' | 'services' | 'links';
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
/** A service on a line of its own always names itself: its row no longer shares the repo's line. */
const showName = (service: LocalEnvService) => named || nameServices || part === 'services' || kindCount[service.remote ? 'feature' : 'local'] > 1;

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
    ? `ConfigMap ${link.namespace}/${link.configmap}, key ${link.key}. This state describes the setting, not the running service’s routing.`
    : null,
].filter(Boolean).join('\n');

/** Links that write one setting become one row with a target per link; the services of every repo, so a target in another repo is found. */
const rows = $derived(linkRows(group.links, env.env?.services ?? all.services));
const clusterText = { approved: 'Approved', verified: 'Rollout verified', 'no-op': 'No change', refused: 'Refused', 'rolled-back': 'Rolled back', unresolved: 'Unresolved' } as const;
const down = (service: LocalEnvService | null) => !!service && service.status !== 'running' && service.status !== 'unhealthy' && service.status !== 'starting';
const targetTip = (target: LinkTarget) => [
  `${target.local ? `${target.local.name}, on this computer: ${statusText[target.local.status]}` : `${target.link.to}, a remote service`}`,
  `${target.link.setting}: ${target.link.key} = ${target.address}`,
  target.link.file ? `File: ${target.link.file}` : null,
].filter(Boolean).join('\n');
/** Unlinking writes the value the targets share for "not linked": a place of its own, shown as one more target. */
const defaultOf = (row: Extract<LinkRow, { kind: 'choice' }>) => {
  const values = new Set(row.targets.map((target) => target.link.unlinkValue));
  const value = values.size === 1 ? [...values][0] : null;
  if (!value || row.targets.some((target) => target.link.value === value)) return null;
  const via = row.selected?.link ?? row.targets[0]!.link;
  return { value, via, key: via.key, on: !row.selected && row.current.endsWith(`= ${value}`) };
};
const fromOf = (row: LinkRow) => (row.kind === 'choice' ? row.from : row.link.from);
/** The links that start from a service drawn in this list hang under it; the rest (their service is elsewhere) stand alone, with both names. */
const childrenOf = (name: string) => rows.filter((row) => fromOf(row) === name);
const loose = $derived(part === 'all' ? rows.filter((row) => !group.services.some((service) => service.name === fromOf(row))) : rows);
function choose(row: Extract<LinkRow, { kind: 'choice' }>, target: LinkTarget): void {
  if (row.selected !== target) env.toggle(target.link, 'link');
}
</script>

{#snippet linkRow(row: LinkRow, attached: boolean)}
  {#if row.kind === 'choice'}
    {@const fallback = defaultOf(row)}
    {@const target = row.selected?.local ?? null}
    <li class="os-env-link os-env-choice" data-link={`${row.from} → ${row.dependency}`} data-arm={row.selected ? (down(target) ? 'down' : 'on') : 'off'}
      title={row.selected ? `${row.current}${down(target) ? `\n${target!.name} is ${statusText[target!.status]}: calls to it fail until it runs` : ''}` : `None of these targets: ${row.current}`}>
      <span class="os-env-linkname">
        <span class="os-env-name os-env-target">{attached ? shortEnvName(row.dependency, shortNames) : `${shortEnvName(row.from, shortNames)} → ${shortEnvName(row.dependency, shortNames)}`}</span>
      </span>
      {#if !row.selected && !fallback?.on}<span class="os-env-chip" title={row.current}>other</span>{/if}
      <span class="grow"></span>
      <!-- Compact picker: the current target on the row, the choices in a popover (was a row of tabs). -->
      <Popover label={`Where ${row.from} sends its calls to ${row.dependency}`} align="end" class="os-link-pop">
        {#snippet trigger({ open, toggle })}
          <button type="button" class="os-link-pick" aria-haspopup="dialog" aria-expanded={open} disabled={!!env.busy} title={row.current} onclick={toggle}>
            {#if env.busy?.startsWith('link:')}<Spinner size={10} />{:else if row.selected?.local}<span class={`os-env-dot ${row.selected.local.status}`} aria-hidden="true"></span>{:else if row.selected}<Icon name="globe" size={10} />{/if}
            {row.selected ? row.selected.label : fallback?.on ? 'default' : 'other'}<Icon name="chevron-down" size={10} />
          </button>
        {/snippet}
        <div class="os-env-targets" role="group" aria-label={`Where ${row.from} sends its calls to ${row.dependency}`}>
          {#each row.targets as target (target.link.id)}
            <Tab variant="panel" selected={row.selected === target} aria-pressed={row.selected === target} title={targetTip(target)} disabled={!!env.busy} onclick={() => choose(row, target)}>
              {#if env.busy === `link:${target.link.id}`}<Spinner size={10} />{:else if target.local}<span class={`os-env-dot ${target.local.status}`} aria-hidden="true"></span>{:else}<Icon name="globe" size={10} />{/if}
              {target.label}
            </Tab>
          {/each}
          {#if fallback}
            <Tab variant="panel" selected={fallback.on} aria-pressed={fallback.on} title={`Not linked: ${fallback.key} = ${fallback.value}`} disabled={!!env.busy} onclick={() => { if (!fallback.on) env.toggle(fallback.via, 'unlink'); }}>
              default
            </Tab>
          {/if}
        </div>
      </Popover>
    </li>
  {:else}
    {@const link = row.link}
    {@const clusterResult = link.cluster ? env.clusterResults[clusterKey(link)] ?? link.cluster.result : null}
    {@const toggles = link.canToggle && (link.status !== 'linked' || link.canUnlink)}
    <li class="os-env-link" data-link={`${link.from} → ${link.to}`} data-arm={link.status === 'linked' ? (down(row.target?.local ?? null) ? 'down' : 'on') : 'off'}
      title={[row.target ? `${linkTip(link)}\n${targetTip(row.target)}` : linkTip(link), link.status === 'linked' && down(row.target?.local ?? null) ? `${row.target!.local!.name} is ${statusText[row.target!.local!.status]}: calls to it fail until it runs` : null].filter(Boolean).join('\n')}>
      <!-- The line from the service above says "this one calls that one"; its colour says whether the link is on (green), on but the target is down (amber) or off (dashed). -->
      <span class="os-env-linkname">
        <span class="os-env-name os-env-target">{attached ? shortEnvName(link.to, shortNames) : `${shortEnvName(link.from, shortNames)} → ${shortEnvName(link.to, shortNames)}`}</span>
        {#if row.target}<span class="os-env-port">({row.target.local ? row.target.label.toLowerCase() : 'remote'})</span>{/if}
      </span>
      {#if link.type === 'configmap'}
        <span class={`os-env-state ${link.status === 'linked' ? 'running' : link.status === 'unlinked' ? 'stopped' : 'unknown'}`}>
          {link.status === 'linked' ? link.cluster ? 'config linked' : 'linked' : link.status === 'unlinked' ? link.cluster ? 'config unlinked' : 'not linked' : 'unknown'}
        </span>
      {/if}
      {#if link.auto}
        <span class="os-env-undeclared" role="img" aria-label="Not declared in env.json"
          data-tip="Not declared in env.json: read from the code, so it is only a hint. Set it up to make it switchable.">
          <Icon name="circle-help" size={13} />
        </span>
      {/if}
      {#if link.hasCheck}
        <span class="os-env-chip" class:warn={link.checkFailed} title={link.checkFailed ? checkTip[link.checkIssue ?? 'other'] : 'The app reads this from the cluster itself'}>{link.checkFailed ? checkText[link.checkIssue ?? 'other'] : 'live'}</span>
        <IconButton icon="rotate-cw" bare class="os-env-retry" label={link.checkFailed ? 'Try reading the cluster again' : 'Read the cluster again'} disabled={!!env.busy && env.busy !== 'check'} busy={env.busy === 'check'} onclick={() => void env.act('check', { action: 'check' })} />
      {/if}
      <span class="grow"></span>
      {#if link.type === 'configmap' && link.cluster}
        <ClusterLinkControl {env} {link} working={featureWorking} />
      {:else if toggles}
        <!-- The word on the button is the state ("Linked" / "Link"); the tooltip says what pressing it does. -->
        <Button size="sm" quiet icon="link-2" class={`os-env-linkbtn ${link.status === 'linked' ? 'on' : ''}`} disabled={!!env.busy} busy={env.busy === `link:${link.id}`}
          aria-label={`${link.status === 'linked' ? 'Unlink' : 'Link'} ${link.from} ${link.status === 'linked' ? 'from' : 'to'} ${link.to}`}
          title={link.status === 'linked' ? `Linked: press to unlink (sets ${link.key} back to ${link.unlinkValue})` : `Not linked: press to link (sets ${link.key} to ${link.value})`}
          onclick={() => env.toggle(link)}>{link.status === 'linked' ? 'Linked' : 'Link'}</Button>
      {:else if link.canToggle && link.status === 'linked'}
        <!-- Linked, but env.json holds no value to go back to: the button stays, disabled, and says why. -->
        <Button size="sm" quiet icon="link-2" class="os-env-linkbtn on" disabled aria-label={`${link.from} is linked to ${link.to}`}
          title={`Linked, and it cannot be unlinked: env.json has no unlinkValue for ${link.key}, so there is no value to put back. Run "Link services…" again and ask for one.`}>Linked</Button>
      {:else if link.auto}
        <!-- A detected link names no setting to write, so there is nothing to flip yet: an agent session finds it and records it in env.json, after which this row gets Link and Unlink. It needs env.json, and nothing else (no stage has to be set up). -->
        {#if env.env?.manifest}
          <Button size="sm" quiet icon="plug" class="os-env-linkbtn" disabled={!!env.busy || featureWorking} busy={env.busy === `setup:${link.id}`}
            aria-label={`Set up ${link.from} to ${link.to} so it can be linked and unlinked`}
            title={`An agent session finds the setting where ${link.from} points at ${link.to} and records it in env.json, so this row gets a Link and an Unlink. Starting it is your confirmation.`}
            onclick={() => void env.session(`setup:${link.id}`, { kind: 'link-services', from: link.from, to: link.to })}>Set up</Button>
        {:else}
          <span class="ws-faint small" title="There is no environment description (env.json) yet: run the Local env or Feature env stage first, and this row can then record the link so it can be switched.">no env.json</span>
        {/if}
      {/if}
      {#if env.busy === `cluster:${link.id}`}
        <span class="os-cluster-result" role="status">Checking cluster and waiting for any rollout…</span>
      {:else if clusterResult && clusterResult.outcome !== 'approved'}
        <span class="os-cluster-result" class:warn={clusterResult.outcome !== 'verified' && clusterResult.outcome !== 'no-op'} role="status">
          <strong>{clusterText[clusterResult.outcome]}:</strong> {clusterResult.message}
        </span>
      {:else if link.cluster?.blocked}
        <span class="os-cluster-result warn" role="status">{link.cluster.blocked}</span>
      {/if}
    </li>
  {/if}
{/snippet}

{#if (part !== 'links' && group.services.length) || (part !== 'services' && rows.length)}
  <ul class="os-env-list os-repo-env" aria-label={named ? 'Other services' : 'Environment'}>
    {#if part !== 'links'}
    {#each group.services as service (service.name)}
      {@const live = service.status === 'running' || service.status === 'unhealthy' || service.status === 'starting'}
      {@const children = part === 'all' ? childrenOf(service.name) : []}
      <li class="os-env-svc" data-service={service.name} data-status={service.status} title={serviceTip(service)}>
        <span class={`os-env-dot ${service.status}`} aria-hidden="true"></span>
        {#if !mode}
          <span class="os-env-kind" class:feature={service.remote}>
            {#if service.remote}<Icon name="globe" size={10} />feature{:else}local{/if}
          </span>
        {/if}
        {#if showName(service)}<span class="os-env-name">{shortEnvName(service.name, shortNames)}</span>{/if}
        {#if service.port}<span class="os-env-port">:{service.port}</span>{/if}
        <!-- A local service with a Stop / Start button needs no "running" or "stopped" beside it: the button says it. Everything else is written. -->
        {#if !(!service.remote && ((service.status === 'running' && service.canStop) || (service.status === 'stopped' && service.canStart)))}<span class={`os-env-state ${service.status}`}>{statusText[service.status]}</span>{/if}
        <span class="grow"></span>
        <!-- Actions are always visible and outline-free (see parity-env.css). -->
        <span class="os-svc-actions">
        {#if service.url && (service.remote || service.status === 'running' || service.status === 'unhealthy')}
          <IconButton quiet icon="external-link" href={service.url} target="_blank" rel="noreferrer" label={`Open ${service.url}`} />
        {/if}
        {#if service.log}
          <IconButton quiet icon="terminal" label="Show the end of its log" onclick={() => env.openLog(service)} />
        {/if}
        {#if !service.remote}
          {#if live}
            {#if service.canStop}
              <IconButton quiet icon="square" label={service.stopsByPort ? `Stop what listens on port ${service.port}` : 'Run its stop command from env.json'} disabled={!!env.busy} busy={env.busy === `stop:${service.name}`} onclick={() => void env.stop(service)} />
            {/if}
          {:else if service.canStart}
            <IconButton quiet icon="play" label="Run its start command from env.json, in the background" disabled={!!env.busy} busy={env.busy === `start:${service.name}`} onclick={() => void env.start(service)} />
          {/if}
        {/if}
        </span>
        <!-- The links that start from this service hang under it on a line, so the pair reads as one thing. -->
        {#if children.length}
          <ul class="os-env-tree" aria-label={`Links of ${service.name}`}>
            {#each children as row (row.kind === 'choice' ? row.id : row.link.id)}{@render linkRow(row, true)}{/each}
          </ul>
        {/if}
      </li>
    {/each}
    {/if}
    {#if part !== 'services'}
      {#each loose as row (row.kind === 'choice' ? row.id : row.link.id)}{@render linkRow(row, false)}{/each}
    {/if}
  </ul>
{/if}
