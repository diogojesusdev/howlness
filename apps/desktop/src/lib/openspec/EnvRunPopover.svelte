<script lang="ts">
import type { LocalEnvService } from '@howlness/protocol';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import Popover from '../ui/Popover.svelte';
import type { ChangeEnv } from './codeState.svelte';
import { envRunCommand, envServiceTip, envStateWord } from './envText';
import { shortEnvName } from './repoGroups';
import './parity-env.css';

/**
 * The Start or Stop control of an environment, with no dialog: it opens a small popover that lists the services this
 * action can run, each with the exact command env.json holds for it, and the row's button runs it. The popover is the
 * confirmation the browser dialog used to give — the same words, shown where the user is already looking. A stale
 * service (its code or setting moved on since it started) also offers Reload there.
 */
let { env, services, action, label, heading = null, shortNames = new Map<string, string>(), busy = false, showReload = true }: {
  env: ChangeEnv;
  /** What this control acts on: for `start` the services that can start now, for `stop` the live (or stale) ones. */
  services: LocalEnvService[];
  action: 'start' | 'stop';
  /** The trigger's tooltip and accessible name, and the popover's. */
  label: string;
  /** A quiet line at the top naming where the services belong (e.g. "Local env · api"). */
  heading?: string | null;
  shortNames?: ReadonlyMap<string, string>;
  /** A start or stop of these services is running: the trigger shows the wait instead of its glyph. */
  busy?: boolean;
  /** Offer Reload for a stale service here (rows that have no Reload icon of their own). */
  showReload?: boolean;
} = $props();

let open = $state(false);
const icon = $derived(action === 'start' ? 'play' : 'square');
const word = $derived(action === 'start' ? 'Start' : 'Stop');

async function run(service: LocalEnvService, what: 'start' | 'stop' | 'reload'): Promise<void> {
  open = false;
  if (what === 'reload') await env.reload(service);
  else if (what === 'start') await env.start(service, true);
  else await env.stop(service, true);
}
</script>

<Popover label={label} align="end" class="os-run-pop" bind:open>
  {#snippet trigger({ open, toggle })}
    <IconButton quiet {icon} {label} size="sm" expanded={open} {busy} disabled={!!env.busy} onclick={toggle} />
  {/snippet}
  <div class="os-run" role="group" aria-label={label}>
    {#if heading}<div class="os-run-head">{heading}</div>{/if}
    {#each services as service (service.name)}
      {@const state = envStateWord(service)}
      {@const command = envRunCommand(service, action)}
      <div class="os-run-row" data-service={service.name}>
        <div class="os-run-what" data-tip={envServiceTip(service)}>
          <span class="os-run-name">
            <span class={`os-env-dot ${service.status}`} aria-hidden="true"></span>
            <span class="os-env-name">{shortEnvName(service.name, shortNames)}</span>
            {#if service.port}<span class="os-env-port">:{service.port}</span>{/if}
            {#if state}<span class={`os-env-state ${service.status}`}>{state}</span>{/if}
            {#if service.stale}<span class="os-env-stale">stale</span>{/if}
          </span>
          {#if command}
            <code class="os-run-cmd">{command}</code>
          {:else if action === 'stop' && service.stopsByPort}
            <span class="os-run-cmd">Stops what listens on port {service.port}</span>
          {/if}
        </div>
        <span class="os-run-btns">
          {#if showReload && action === 'stop' && service.stale}
            <Button size="sm" quiet title={`${service.stale.reason}: stop it and start it again so it runs the current code`}
              disabled={!!env.busy} onclick={() => void run(service, 'reload')}>Reload</Button>
          {/if}
          <Button size="sm" busy={env.busy === `${action}:${service.name}`} disabled={!!env.busy}
            title={action === 'start'
              ? 'Run its start command from env.json on this computer'
              : service.stopCommand ? 'Run its stop command from env.json on this computer' : `Stop what listens on port ${service.port}`}
            onclick={() => void run(service, action)}>{word}</Button>
        </span>
      </div>
    {/each}
  </div>
</Popover>

<style>
  /* The panel floats free of the page: a comfortable reading width, never wider than the window allows. */
  :global(.os-run-pop) { width: max-content; min-width: 260px; max-width: min(400px, calc(100vw - 16px)); }
  .os-run { display: grid; gap: 8px; min-width: 0; }
  /* The line that names where the services belong ("Local env · orders-api"): written as the names really are, never in capitals. */
  .os-run-head { font-size: var(--type-micro); font-weight: 600; color: var(--faint); }
  /* One service: its name and state, the command under it, and the action at the end of the row. */
  .os-run-row { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }
  .os-run-what { display: grid; gap: 2px; flex: 1 1 auto; min-width: 0; }
  .os-run-name { display: inline-flex; align-items: center; gap: 5px; min-width: 0; font-size: var(--type-hint); }
  .os-run-name .os-env-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .os-run-cmd { font: var(--type-micro) var(--mono); color: var(--faint); white-space: pre-wrap; overflow-wrap: anywhere; min-width: 0; }
  .os-run-btns { display: inline-flex; align-items: center; gap: 4px; flex: none; }
</style>
