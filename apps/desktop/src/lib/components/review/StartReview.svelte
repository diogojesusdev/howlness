<script lang="ts">
/**
 * Starts an AI review. The button starts one at once with what was used last; the arrow opens the choices (how
 * thorough, which agent and model). When commits arrived it offers a quick look at only what they touched.
 */
import type { ReviewConfiguration } from '@howlness/protocol';
import { fmtContext } from '../../format';
import { resolveContext, resolveModel, resolveThinking } from '../../lastUsed';
import { desk } from '../../review/desk.svelte';
import { store } from '../../store.svelte';
import Button from '../../ui/Button.svelte';
import Field from '../../ui/Field.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Popover from '../../ui/Popover.svelte';
import Select from '../../ui/Select.svelte';

type Kind = 'single' | 'complex' | 'affected';
let open = $state(false);
let kind = $state<Kind>('single');
/** What the user changed here; everything else follows the last review, then the last-used settings. */
let picked = $state<ReviewConfiguration>({});

const last = $derived.by(() => {
  for (const review of [desk.review, ...store.reviews]) for (const run of review?.runs ?? []) if (run.configuration && run.configuration.backend === store.backend) return run.configuration;
  return null;
});
const settings = $derived(store.app?.settings);
const model = $derived(resolveModel({ explicit: picked.model, session: last?.model, settings, backend: store.backend, catalog: store.models }) ?? '');
const info = $derived(store.models.find((item) => `${item.provider}/${item.id}` === model));
const levels = $derived(info?.thinkingLevels?.length ? info.thinkingLevels : ['low', 'medium', 'high', 'xhigh', 'max']);
const thinking = $derived.by(() => {
  const wanted = resolveThinking({ explicit: picked.thinking, session: last?.thinking, settings, backend: store.backend });
  return levels.includes(wanted) ? wanted : levels.includes('high') ? 'high' : levels[0]!;
});
const agents = $derived(store.presets.filter((preset) => !preset.disabled && !preset.hidden).map((preset) => ({ value: preset.id, label: preset.name, tip: preset.description ?? '', keywords: preset.description ?? '' })));
const agent = $derived([picked.presetId, last?.presetId, 'code-reviewer'].find((id) => id && agents.some((item) => item.value === id)) ?? agents[0]?.value ?? 'code-reviewer');
const context = $derived(picked.contextTier ?? last?.contextTier ?? resolveContext({ settings, backend: store.backend }).contextTier ?? 'default');
const affected = $derived(desk.affected.count);
const depth = $derived<Kind>(kind === 'affected' && !affected ? 'single' : kind);
const again = $derived(!!desk.review?.runs.length);

const DEPTHS = $derived<{ id: Kind; label: string; text: string }[]>([
  ...(affected ? [{ id: 'affected' as const, label: `Only what changed (${affected})`, text: 'One reviewer checks the findings and comments that new commits touched.' }] : []),
  { id: 'single', label: 'Standard', text: 'One reviewer reads the change, the code around it and its tests.' },
  { id: 'complex', label: 'Deep', text: 'Two reviewers work apart, then a third checks and merges what they found. Slower and costs more.' },
]);

async function start(which: Kind): Promise<void> {
  const ok = await desk.start(which, {
    backend: store.backend, presetId: agent, thinking, ...(model ? { model } : {}),
    // Sent always, so a remembered "Long" cannot turn a chosen "Default" back on inside the engine.
    ...(store.backend === 'copilot' ? { contextTier: context } : {}),
  });
  if (ok) open = false;
}
</script>

<span class="rv-split">
  <Button variant="default" class="rv-start" icon="scan-search" busy={!!desk.busy.start} disabled={!!desk.activeRun} title={desk.activeRun ? 'An AI review is running' : `${info?.name ?? 'The last used model'}, ${thinking} effort`} onclick={() => void start('single')}>{again ? 'Review again' : 'Review with AI'}</Button>
  <Popover bind:open align="end" label="AI review options" class="rv-pop">
    {#snippet trigger({ open: shown, toggle })}
      <IconButton size="md" icon="chevron-down" label="AI review options" expanded={shown} disabled={!!desk.activeRun} onclick={toggle} />
    {/snippet}
    <form class="rv-form" onsubmit={(event) => { event.preventDefault(); void start(depth); }}>
      <div class="rv-choices" role="radiogroup" aria-label="How thorough">
        {#each DEPTHS as item (item.id)}
          <label class:on={depth === item.id}><input type="radio" name="rv-depth" value={item.id} checked={depth === item.id} onchange={() => (kind = item.id)} /><strong>{item.label}</strong><span>{item.text}</span></label>
        {/each}
      </div>
      <Field label="Agent"><Select options={agents} value={agent} ariaLabel="Agent" onchange={(value) => (picked.presetId = value)} /></Field>
      <Field label="Model"><Select options={store.models.map((item) => ({ value: `${item.provider}/${item.id}`, label: item.name, hint: item.contextWindow ? fmtContext(item.contextWindow) : '' }))} value={model} ariaLabel="Model" onchange={(value) => (picked.model = value)} /></Field>
      <Field label="Effort"><Select options={levels.map((level) => ({ value: level, label: level }))} value={thinking} ariaLabel="Effort" onchange={(value) => (picked.thinking = value)} /></Field>
      {#if store.backend === 'copilot'}
        <Field label="Context"><Select options={[{ value: 'default', label: 'Default' }, { value: 'long_context', label: 'Long, if the model has it' }]} value={context} ariaLabel="Context" onchange={(value) => (picked.contextTier = value as ReviewConfiguration['contextTier'])} /></Field>
      {/if}
      <div class="rv-form-foot"><span class="rv-quiet">Runs on {store.backend === 'copilot' ? 'GitHub Copilot' : store.backend === 'deepseek' ? 'DeepSeek' : 'OpenRouter'}. It never writes to GitHub.</span><Button variant="primary" type="submit" busy={!!desk.busy.start}>Start review</Button></div>
    </form>
  </Popover>
</span>
