<script lang="ts">
import type { OpenSpecStageDefaults, StageInfo } from '@howlness/protocol';
import { shortModel } from '../format';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import CustomStages from './CustomStages.svelte';
import ShippedStages from './ShippedStages.svelte';
import { openspec } from './openspec.svelte';

/**
 * OpenSpec settings: the model and effort of the two stage tiers (global), and
 * per stage of this folder the skill that runs it and its prompt template.
 */
const THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

const settings = $derived(openspec.settings);
let open = $state<string | null>(null);
let draft = $state('');
let saving = $state<string | null>(null);

function edit(stage: StageInfo) {
  if (open === stage.name) {
    open = null;
    return;
  }
  open = stage.name;
  draft = settings?.scope.templates[stage.name] ?? stage.template;
}

async function run(key: string, task: () => Promise<unknown>) {
  saving = key;
  try {
    await task();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    saving = null;
  }
}

const skillValue = (stage: string) => {
  const saved = settings?.scope.skills[stage];
  return saved === undefined ? '__auto' : saved;
};

function setTier(tier: 'strong' | 'normal', key: 'model' | 'thinking', value: string) {
  if (!settings) return;
  const next: OpenSpecStageDefaults = { ...settings.stageDefaults, [tier]: { ...settings.stageDefaults[tier], [key]: key === 'model' && !value ? null : value } };
  void run(`tier:${tier}`, () => openspec.saveSettings({ stageDefaults: next }));
}
</script>

<section class="os-settings" aria-label="OpenSpec settings">
  <header class="os-detail-head">
    <div class="os-detail-title"><span class="ws-key">Settings</span><h3>OpenSpec stages</h3></div>
  </header>
  {#if !settings}
    <p class="ws-faint small"><Spinner size={11} /> Loading…</p>
  {:else}
    <div class="os-set-block">
      <h4>Models per tier <small class="ws-faint">for every OpenSpec folder</small></h4>
      <p class="ws-faint small">Propose, Review and Code review use the strong tier; the other stages the normal one. "Session default" uses the model new sessions get.</p>
      {#each ['strong', 'normal'] as const as tier (tier)}
        <div class="os-grid os-tier">
          <span class="os-field-label">{tier}{#if saving === `tier:${tier}`} <Spinner size={10} />{/if}</span>
          <select aria-label={`${tier} tier model`} value={settings.stageDefaults[tier].model ?? ''} onchange={(event) => setTier(tier, 'model', event.currentTarget.value)}>
            <option value="">Session default</option>
            {#each store.models as item (`${item.provider}/${item.id}`)}
              <option value={`${item.provider}/${item.id}`}>{shortModel(item.id)}</option>
            {/each}
            {#if settings.stageDefaults[tier].model && !store.models.some((item) => `${item.provider}/${item.id}` === settings.stageDefaults[tier].model)}
              <option value={settings.stageDefaults[tier].model}>{settings.stageDefaults[tier].model}</option>
            {/if}
          </select>
          <select aria-label={`${tier} tier effort`} value={settings.stageDefaults[tier].thinking} onchange={(event) => setTier(tier, 'thinking', event.currentTarget.value)}>
            {#each THINKING as level (level)}<option value={level}>{level}</option>{/each}
          </select>
        </div>
      {/each}
    </div>

    <div class="os-set-block">
      <h4>Stages in this folder</h4>
      <p class="ws-faint small">Variables: {#each settings.variables as name, index (name)}<code>{`{${name}}`}</code>{index < settings.variables.length - 1 ? ' ' : ''}{/each}</p>
      <ul class="os-set-stages">
        {#each settings.stages as stage (stage.name)}
          {@const custom = settings.scope.templates[stage.name] !== undefined}
          <li class="os-set-stage">
            <div class="os-set-row">
              <span class="os-set-name">{stage.name}</span>
              <span class="ws-faint small">{stage.step} · {stage.tier}{stage.presetId ? ` · ${stage.presetId}` : ''}{stage.check ? ' · check' : ''}{stage.custom ? ` · ${stage.custom === 'global' ? 'library' : 'custom'}` : ''}</span>
              <span class="grow"></span>
              <select aria-label={`Skill for ${stage.name}`} value={skillValue(stage.name)}
                onchange={(event) => {
                  const value = event.currentTarget.value;
                  void run(`skill:${stage.name}`, () => openspec.saveSettings({ skills: { [stage.name]: value === '__auto' ? null : value } }));
                }}>
                <option value="__auto">Skill: automatic</option>
                <option value="">Plain session</option>
                {#each settings.skillOptions as name (name)}<option value={name}>{name}</option>{/each}
                {#if settings.scope.skills[stage.name] && !settings.skillOptions.includes(settings.scope.skills[stage.name]!)}
                  <option value={settings.scope.skills[stage.name]}>{settings.scope.skills[stage.name]}</option>
                {/if}
              </select>
              <button type="button" class="ws-btn-tiny" aria-expanded={open === stage.name} onclick={() => edit(stage)}>
                <Icon name="pencil" size={11} />Prompt{custom ? ' (edited)' : ''}
              </button>
            </div>
            {#if open === stage.name}
              <textarea class="os-textarea" rows="8" aria-label={`Prompt template for ${stage.name}`} bind:value={draft}></textarea>
              <div class="os-dialog-foot">
                {#if custom}
                  <button type="button" class="ws-btn-small" disabled={saving !== null}
                    onclick={() => void run(`tpl:${stage.name}`, async () => { await openspec.saveSettings({ templates: { [stage.name]: null } }); draft = stage.template; })}>
                    <Icon name="undo" size={11} />Reset to default
                  </button>
                {/if}
                <button type="button" class="ws-btn-save" disabled={saving !== null || !draft.trim()}
                  onclick={() => void run(`tpl:${stage.name}`, () => openspec.saveSettings({ templates: { [stage.name]: draft === stage.template ? null : draft } }))}>
                  {#if saving === `tpl:${stage.name}`}<Spinner size={11} />{:else}<Icon name="save" size={11} />{/if}Save
                </button>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    </div>
    {#if openspec.scopeId}<ShippedStages scopeId={openspec.scopeId} />{/if}
    {#if openspec.scopeId}<CustomStages scopeId={openspec.scopeId} />{/if}
  {/if}
</section>
