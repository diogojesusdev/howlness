<script lang="ts">
import Textarea from '../ui/Textarea.svelte';
import Select from '../ui/Select.svelte';
import Button from '../ui/Button.svelte';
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
  // The Settings page's stage table shows these tier defaults: refresh the app state it reads them from.
  void run(`tier:${tier}`, async () => { await openspec.saveSettings({ stageDefaults: next }); await store.refreshState(); });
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
      <p class="ws-faint small">Propose, Review and Code review use the strong tier; the other stages the normal one. "Last used" uses the model you last ran a session with.</p>
      {#each ['strong', 'normal'] as const as tier (tier)}
        <div class="os-grid os-tier">
          <span class="os-field-label">{tier}{#if saving === `tier:${tier}`} <Spinner size={10} />{/if}</span>
          <Select options={[{ value: '', label: 'Last used' }, ...store.models.map((item) => ({ value: `${item.provider}/${item.id}`, label: shortModel(item.id) })), ...(settings.stageDefaults[tier].model && !store.models.some((item) => `${item.provider}/${item.id}` === settings.stageDefaults[tier].model) ? [{ value: settings.stageDefaults[tier].model!, label: settings.stageDefaults[tier].model! }] : [])]} value={settings.stageDefaults[tier].model ?? ''} onchange={(next) => setTier(tier, 'model', next)} ariaLabel={`${tier} tier model`} />
          <Select options={THINKING.map((level) => ({ value: level, label: level }))} value={settings.stageDefaults[tier].thinking} onchange={(next) => setTier(tier, 'thinking', next)} ariaLabel={`${tier} tier effort`} />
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
              <Select options={[{ value: '__auto', label: 'Skill: automatic' }, { value: '', label: 'Plain session' }, ...settings.skillOptions.map((name) => ({ value: name, label: name })), ...(settings.scope.skills[stage.name] && !settings.skillOptions.includes(settings.scope.skills[stage.name]!) ? [{ value: settings.scope.skills[stage.name]!, label: settings.scope.skills[stage.name]! }] : [])]} value={skillValue(stage.name)} onchange={(next) => void run(`skill:${stage.name}`, () => openspec.saveSettings({ skills: { [stage.name]: next === '__auto' ? null : next } }))} ariaLabel={`Skill for ${stage.name}`} />
              <Button size="sm" aria-expanded={open === stage.name} onclick={() => edit(stage)}>
                <Icon name="pencil" size={11} />Prompt{custom ? ' (edited)' : ''}
              </Button>
            </div>
            {#if open === stage.name}
              <Textarea rows={8} aria-label={`Prompt template for ${stage.name}`} bind:value={draft} class="os-textarea" />
              <div class="os-dialog-foot">
                {#if custom}
                  <Button disabled={saving !== null} onclick={() => void run(`tpl:${stage.name}`, async () => { await openspec.saveSettings({ templates: { [stage.name]: null } }); draft = stage.template; })}>
                    <Icon name="undo" size={11} />Reset to default
                  </Button>
                {/if}
                <Button variant="save" disabled={saving !== null || !draft.trim()} onclick={() => void run(`tpl:${stage.name}`, () => openspec.saveSettings({ templates: { [stage.name]: draft === stage.template ? null : draft } }))}>
                  {#if saving === `tpl:${stage.name}`}<Spinner size={11} />{:else}<Icon name="save" size={11} />{/if}Save
                </Button>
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
