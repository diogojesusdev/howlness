<script lang="ts">
import Input from '../ui/Input.svelte';
import Select from '../ui/Select.svelte';
import Button from '../ui/Button.svelte';
import type { StageAction } from '@howlness/protocol';
import Spinner from '../components/Spinner.svelte';
import type { ChangeEnv } from './codeState.svelte';
import EnvLines from './EnvLines.svelte';
import type { EnvGroup } from './repoGroups';

/**
 * What is environment-wide in the Code section, under its header: the link-two-services form, the services and
 * links that match no repo ("Other services"), hints and the env.json problems. The controls (Start all, Find
 * deployment, Read cluster, Link services) live in the Code header, as buttons or in its ⋯ menu when there are
 * several; the services themselves are listed on their repo's row.
 */
let { env, other, showOther = false, featureEnv = null, mode = null, shortNames = new Map<string, string>() }: { env: ChangeEnv; other: EnvGroup; showOther?: boolean; featureEnv?: StageAction | null; mode?: 'local' | 'feature' | null; shortNames?: ReadonlyMap<string, string> } = $props();

const status = $derived(env.env);
const remote = $derived(status?.services.filter((service) => service.remote) ?? []);
/** What "Other services" lists in the environment on show (the same split as EnvLines). */
const remoteNames = $derived(new Set(other.services.filter((service) => service.remote).map((service) => service.name)));
const otherCount = $derived(!mode ? other.services.length + other.links.length
  : other.services.filter((service) => !!service.remote === (mode === 'feature')).length
    + other.links.filter((link) => (link.type === 'configmap' || remoteNames.has(link.from)) === (mode === 'feature')).length);

function startPair() {
  const pair = env.pair;
  if (!pair || pair.from === pair.to) return;
  void env.session('pair', { kind: 'link-services', from: pair.from, to: pair.to, note: pair.note.trim() || undefined });
}
</script>

{#if status}
  <section class="os-env" aria-label="Environment">
    {#if env.pair}
      <div class="os-env-pair" role="group" aria-label="Link two services">
        <Select options={[...status.services.map((service) => ({ value: service.name, label: `${service.name}${service.remote ? ' (cluster)' : ''}` }))]} value={env.pair.from} onchange={(next) => { env.pair!.from = next as typeof env.pair.from; }} ariaLabel="Service that calls" />
        <span aria-hidden="true">→</span>
        <Select options={[...status.services.map((service) => ({ value: service.name, label: `${service.name}${service.remote ? ' (cluster)' : ''}` }))]} value={env.pair.to} onchange={(next) => { env.pair!.to = next as typeof env.pair.to; }} ariaLabel="Service that is called" />
        <Input placeholder="Hint (optional): setting name, file…" aria-label="Hint for the session" bind:value={env.pair.note} class="os-env-note" />
        <Button size="sm" disabled={!!env.busy || env.pair.from === env.pair.to} onclick={startPair}>
          {#if env.busy === 'pair'}<Spinner size={10} />{/if}Start
        </Button>
        <Button size="sm" onclick={() => (env.pair = null)}>Cancel</Button>
      </div>
    {/if}
    {#if status.error}
      <div class="os-banner err small" role="alert">{status.error}</div>
    {/if}
    {#if showOther && otherCount > 0}
      <div class="os-env-sub">Other services</div>
      <EnvLines {env} group={other} {featureEnv} named {mode} {shortNames} />
    {/if}
    {#if featureEnv && !remote.length && mode !== 'local'}
      <p class="ws-faint small os-env-hint">No feature deployment recorded yet: <strong>Find deployment</strong>, in the Code header, looks for it in the cluster (it only reads).</p>
    {/if}
    {#if status.manifest && !status.services.length && mode !== 'feature'}
      <p class="ws-faint small os-env-hint">env.json lists no services.</p>
    {/if}
  </section>
{:else if env.error}
  <div class="os-banner err small" role="alert">Environment: {env.error}</div>
{/if}
