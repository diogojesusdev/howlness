<script lang="ts">
/**
 * Starts an AI review. The button starts one at once with what was used last; the arrow opens the choices (how
 * thorough, which agent and model). When commits arrived it offers a quick look at only what they touched.
 */
import type { ContextTier, ReviewConfiguration, ReviewRole } from '@howlness/protocol';
import { fmtContext } from '../../format';
import { resolveContext, resolveModel, resolveThinking } from '../../lastUsed';
import { contextChoiceOptions } from '../../openspec/stageContext';
import { desk } from '../../review/desk.svelte';
import { store } from '../../store.svelte';
import Button from '../../ui/Button.svelte';
import Field from '../../ui/Field.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Popover from '../../ui/Popover.svelte';
import Segmented from '../../ui/Segmented.svelte';
import Select from '../../ui/Select.svelte';

type Kind = 'single' | 'complex' | 'affected';
type Mode = 'shared' | 'roles';
/** What a picker row shows for one session: the agent, model, effort and context it would run with. */
interface Settled { agent: string; model: string; thinking: string; context: ContextTier }

const ROLES: { id: ReviewRole; label: string; hint: string }[] = [
  { id: 'a', label: 'Reviewer A', hint: 'works apart' },
  { id: 'b', label: 'Reviewer B', hint: 'works apart' },
  { id: 'judge', label: 'Judge', hint: 'checks and merges' },
];

let open = $state(false);
let kind = $state<Kind>('single');
let mode = $state<Mode | null>(null);
/** What the user changed here; everything else follows the last review, then the last-used settings. */
let picked = $state<ReviewConfiguration>({});
let pickedRoles = $state<Partial<Record<ReviewRole, ReviewConfiguration>>>({});

const last = $derived.by(() => {
  for (const review of [desk.review, ...store.reviews]) for (const run of review?.runs ?? []) if (run.configuration && run.configuration.backend === store.backend) return run.configuration;
  return null;
});
const settings = $derived(store.app?.settings);
const agents = $derived(store.presets.filter((preset) => !preset.disabled && !preset.hidden).map((preset) => ({ value: preset.id, label: preset.name, tip: preset.description ?? '', keywords: preset.description ?? '' })));
const modelOptions = $derived(store.models.map((item) => ({ value: `${item.provider}/${item.id}`, label: item.name, hint: item.contextWindow ? fmtContext(item.contextWindow) : '' })));
const infoOf = (model: string) => store.models.find((item) => `${item.provider}/${item.id}` === model);
const levelsOf = (model: string) => {
  const info = infoOf(model);
  return info?.thinkingLevels?.length ? info.thinkingLevels : ['low', 'medium', 'high', 'xhigh', 'max'];
};

/** One session's settings: its own picks, then what it ran with last time, then `base` (the shared choice), then the defaults. */
function settle(own: ReviewConfiguration | undefined, remembered: ReviewConfiguration | null | undefined, base?: Settled): Settled {
  const model = resolveModel({ explicit: own?.model, session: remembered?.model ?? base?.model, settings, backend: store.backend, catalog: store.models }) ?? '';
  const levels = levelsOf(model);
  const wanted = resolveThinking({ explicit: own?.thinking, session: remembered?.thinking ?? base?.thinking, settings, backend: store.backend });
  const wantedContext = own?.contextTier ?? remembered?.contextTier ?? base?.context ?? resolveContext({ settings, backend: store.backend }).contextTier ?? 'default';
  const sizes = infoOf(model)?.contextSizes;
  return {
    model,
    thinking: levels.includes(wanted) ? wanted : levels.includes('high') ? 'high' : levels[0]!,
    agent: [own?.presetId, remembered?.presetId, base?.agent, 'code-reviewer'].find((id) => id && agents.some((item) => item.value === id)) ?? agents[0]?.value ?? 'code-reviewer',
    // A model known to have no long tier starts on Default, whatever was used last.
    context: wantedContext === 'long_context' && sizes && !sizes.long_context ? 'default' : wantedContext,
  };
}
/** What is sent for one session. Context is sent always, so a remembered "Long" cannot turn a chosen "Default" back on inside the engine. */
const configurationOf = (item: Settled): ReviewConfiguration => ({
  presetId: item.agent, thinking: item.thinking, ...(item.model ? { model: item.model } : {}),
  ...(store.backend === 'copilot' ? { contextTier: item.context } : {}),
});

const shared = $derived(settle(picked, last));
const roleSettings = $derived(Object.fromEntries(ROLES.map((role) => [role.id, settle(pickedRoles[role.id], last?.roles?.[role.id], shared)])) as Record<ReviewRole, Settled>);
const info = $derived(store.models.find((item) => `${item.provider}/${item.id}` === shared.model));
const affected = $derived(desk.affected.count);
const depth = $derived<Kind>(kind === 'affected' && !affected ? 'single' : kind);
const again = $derived(!!desk.review?.runs.length);

const DEPTHS = $derived<{ id: Kind; label: string; text: string }[]>([
  ...(affected ? [{ id: 'affected' as const, label: `Only what changed (${affected})`, text: 'One reviewer checks the findings and comments that new commits touched.' }] : []),
  { id: 'single', label: 'Standard', text: 'One reviewer reads the change, the code around it and its tests.' },
  { id: 'complex', label: 'Deep', text: 'Two reviewers work apart, then a third checks and merges what they found. Slower and costs more.' },
]);

const split = $derived<Mode>(depth === 'complex' ? mode ?? (last?.roles ? 'roles' : 'shared') : 'shared');

async function start(which: Kind): Promise<void> {
  const roles = which === 'complex' && split === 'roles' ? Object.fromEntries(ROLES.map((role) => [role.id, configurationOf(roleSettings[role.id])])) : undefined;
  const ok = await desk.start(which, { backend: store.backend, ...configurationOf(shared), ...(roles ? { roles } : {}) });
  if (ok) open = false;
}
</script>

{#snippet fields(item: Settled, pick: (patch: ReviewConfiguration) => void, name: string)}
  <div class={name ? 'rv-pair' : 'rv-stack'}>
    <Field label="Agent"><Select options={agents} value={item.agent} ariaLabel={`${name}agent`} onchange={(value) => pick({ presetId: value })} /></Field>
    <Field label="Model"><Select options={modelOptions} value={item.model} ariaLabel={`${name}model`} onchange={(value) => pick({ model: value })} /></Field>
    <Field label="Effort"><Select options={levelsOf(item.model).map((level) => ({ value: level, label: level }))} value={item.thinking} ariaLabel={`${name}effort`} onchange={(value) => pick({ thinking: value })} /></Field>
    {#if store.backend === 'copilot'}
      <Field label="Context"><Select options={contextChoiceOptions({ copilot: true, sizes: infoOf(item.model)?.contextSizes, current: item.context, emptyLabel: null })} value={item.context} ariaLabel={`${name}context`} onchange={(value) => pick({ contextTier: value as ContextTier })} /></Field>
    {/if}
  </div>
{/snippet}

<span class="rv-split">
  <Button variant="default" class="rv-start" icon="scan-search" busy={!!desk.busy.start} disabled={!!desk.activeRun} title={desk.activeRun ? 'An AI review is running' : `${info?.name ?? 'The last used model'}, ${shared.thinking} effort`} onclick={() => void start('single')}>{again ? 'Review again' : 'Review with AI'}</Button>
  <Popover bind:open align="end" label="AI review options" maxHeight={900} class={`rv-pop ${split === 'roles' ? 'rv-roles' : ''}`}>
    {#snippet trigger({ open: shown, toggle })}
      <IconButton size="md" icon="chevron-down" label="AI review options" expanded={shown} disabled={!!desk.activeRun} onclick={toggle} />
    {/snippet}
    <form class="rv-form" onsubmit={(event) => { event.preventDefault(); void start(depth); }}>
      <div class="rv-choices" role="radiogroup" aria-label="How thorough">
        {#each DEPTHS as item (item.id)}
          <label class:on={depth === item.id}><input type="radio" name="rv-depth" value={item.id} checked={depth === item.id} onchange={() => (kind = item.id)} /><strong>{item.label}</strong><span>{item.text}</span></label>
        {/each}
      </div>
      {#if depth === 'complex'}
        <Segmented label="Settings of the three reviewers" value={split} onchange={(next) => (mode = next)} options={[{ value: 'shared', label: 'Same for all', title: 'Both reviewers and the judge use one agent, model, effort and context' }, { value: 'roles', label: 'Per role', title: 'Pick them separately for reviewer A, reviewer B and the judge' }]} />
      {/if}
      {#if split === 'roles'}
        {#each ROLES as role (role.id)}
          <div class="rv-role" role="group" aria-label={role.label}>
            <div class="rv-role-head"><strong>{role.label}</strong><span class="rv-quiet">{role.hint}</span></div>
            {@render fields(roleSettings[role.id], (patch) => { pickedRoles[role.id] = { ...pickedRoles[role.id], ...patch }; }, `${role.label} `)}
          </div>
        {/each}
      {:else}
        {@render fields(shared, (patch) => Object.assign(picked, patch), '')}
      {/if}
      <div class="rv-form-foot"><span class="rv-quiet">Runs on {store.backend === 'copilot' ? 'GitHub Copilot' : store.backend === 'deepseek' ? 'DeepSeek' : 'OpenRouter'}. It never writes to GitHub.</span><Button variant="primary" type="submit" busy={!!desk.busy.start}>Start review</Button></div>
    </form>
  </Popover>
</span>
