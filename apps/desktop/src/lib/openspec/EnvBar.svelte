<script lang="ts">
import type { StageAction } from '@howlness/protocol';
import type { ChangeEnv } from './codeState.svelte';
import EnvLines from './EnvLines.svelte';
import type { EnvGroup } from './repoGroups';

/**
 * What is environment-wide in the Code section, under its header: the services and
 * links that match no repo ("Other services"), hints and the env.json problems.
 * Linking two services is the graph's own flow (drag a Link dot onto another
 * lane's target dot, then confirm in the popover at the source dot), not a form
 * here. The controls (Start all, Find deployment, Read cluster) live in the
 * Code header.
 */
let { env, other, showOther = false, featureEnv = null, mode = null, shortNames = new Map<string, string>() }: { env: ChangeEnv; other: EnvGroup; showOther?: boolean; featureEnv?: StageAction | null; mode?: 'local' | 'feature' | null; shortNames?: ReadonlyMap<string, string> } = $props();

const status = $derived(env.env);
const remote = $derived(status?.services.filter((service) => service.remote) ?? []);
/** What "Other services" lists in the environment on show (the same split as EnvLines). */
const remoteNames = $derived(new Set(other.services.filter((service) => service.remote).map((service) => service.name)));
const otherCount = $derived(!mode ? other.services.length + other.links.length
  : other.services.filter((service) => !!service.remote === (mode === 'feature')).length
    + other.links.filter((link) => (link.type === 'configmap' || remoteNames.has(link.from)) === (mode === 'feature')).length);
</script>

{#if status}
  <section class="os-env" aria-label="Environment">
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
