<script lang="ts">
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
import Switch from '../ui/Switch.svelte';
import type { BackendId, CustomStage, ModelInfo, OpenSpecConfigPatch, OpenSpecConfigPayload, OpenSpecStep, StageInfo, ShippedStageInfo } from '@howlness/protocol';
import { tick } from 'svelte';
import Button from '../ui/Button.svelte';
import Card from '../ui/Card.svelte';
import Chip from '../ui/Chip.svelte';
import Icon from '../components/Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import Input from '../ui/Input.svelte';
import Select from '../ui/Select.svelte';
import Spinner from '../components/Spinner.svelte';
import Textarea from '../ui/Textarea.svelte';
import { store } from '../store.svelte';
import { fetchOpenSpecConfig, saveOpenSpecConfig } from './openspec.svelte';
import StageChoiceCells from './StageChoiceCells.svelte';
import { stageChoices } from './stageChoices.svelte';
import { FALLBACK_STAGE_ICON, stageIconName } from './stageStyle';
import './openspec.css';

/**
 * Settings → OpenSpec → Stages: one card for every stage. Each row of a step (Propose, Apply, Archive) holds the
 * stage's persona, model, effort and context, saved as they are picked; the stage name opens its prompt template and
 * skill beneath. Below come the optional stages that ship with howlness and the user's own stages. Everything here is
 * app-wide: every OpenSpec workspace starts its stage sessions with these choices (`stageChoices` holds the picks).
 */
let { backend, models }: { backend: BackendId; models: ModelInfo[] } = $props();

const STEPS: OpenSpecStep[] = ['Propose', 'Apply', 'Archive'];

interface CustomDraft {
  /** The name the stage had before this edit (null: a new stage). */
  original: string | null;
  name: string;
  step: OpenSpecStep;
  icon: string;
  check: boolean;
  tier: 'strong' | 'normal';
  words: string;
  own: string;
  preset: string;
  task: string;
  context: string;
}

let config = $state<OpenSpecConfigPayload | null>(null);
let loading = $state(true);
let error = $state<string | null>(null);
let saving = $state<string | null>(null);
/** The stage whose prompt editor is open, or null. */
let open = $state<string | null>(null);
let draft = $state('');
let editor = $state<HTMLTextAreaElement | null>(null);
let picker = $state<HTMLInputElement | null>(null);
let custom = $state<CustomDraft | null>(null);

$effect(() => {
  void load();
});

$effect(() => {
  void stageChoices.load(backend);
});

async function load(): Promise<void> {
  loading = true;
  try {
    config = await fetchOpenSpecConfig();
    error = null;
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure);
  } finally {
    loading = false;
  }
}

async function apply(patch: OpenSpecConfigPatch, key: string): Promise<boolean> {
  if (saving !== null) return false;
  saving = key;
  error = null;
  try {
    config = await saveOpenSpecConfig(patch);
    if (patch.customStages || patch.shippedStages) void stageChoices.reload();
    return true;
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure);
    return false;
  } finally {
    saving = null;
  }
}

/** Every stage an OpenSpec workspace can run: built-ins, Summary, enabled shipped stages and custom stages. */
const groups = $derived.by(() => {
  const all = config?.stages ?? [];
  return STEPS.map((step) => ({ step, stages: all.filter((stage) => stage.step === step) })).filter((group) => group.stages.length > 0);
});

const customStages = $derived(config?.customStages ?? []);

$effect(() => {
  if (open && config && !config.stages.some((stage) => stage.name === open)) open = null;
  if (custom && config && custom.original && !config.customStages.some((stage) => stage.name === custom!.original)) custom = null;
});

function edit(stage: StageInfo): void {
  if (open === stage.name) {
    open = null;
    return;
  }
  open = stage.name;
  draft = config?.templates[stage.name] ?? stage.template;
}

function insertVariable(name: string): void {
  const token = `{${name}}`;
  if (!editor) {
    draft += token;
    return;
  }
  const start = editor.selectionStart ?? draft.length;
  const end = editor.selectionEnd ?? start;
  draft = `${draft.slice(0, start)}${token}${draft.slice(end)}`;
  void tick().then(() => {
    editor?.focus();
    editor?.setSelectionRange(start + token.length, start + token.length);
  });
}

async function saveTemplate(stage: StageInfo): Promise<void> {
  const next = draft === stage.template ? null : draft;
  await apply({ templates: { [stage.name]: next } }, `tpl:${stage.name}`);
}

async function resetTemplate(stage: StageInfo): Promise<void> {
  if (await apply({ templates: { [stage.name]: null } }, `tpl:${stage.name}`)) draft = stage.template;
}

async function loadPromptFile(stage: StageInfo, event: Event & { currentTarget: HTMLInputElement }): Promise<void> {
  const file = event.currentTarget.files?.[0];
  event.currentTarget.value = '';
  if (!file) return;
  draft = (await file.text()).replace(/\r\n/g, '\n');
  error = null;
}

function skillValue(stage: string): string {
  const saved = config?.skills[stage];
  return saved === undefined ? '__auto' : saved;
}

async function saveSkill(stage: StageInfo, next: string): Promise<void> {
  await apply({ skills: { [stage.name]: next === '__auto' ? null : next } }, `skill:${stage.name}`);
}

async function toggleShipped(item: ShippedStageInfo, enabled: boolean): Promise<void> {
  await apply({ shippedStages: { [item.name]: enabled } }, `shipped:${item.name}`);
}

function blankCustom(): CustomDraft {
  return { original: null, name: '', step: 'Apply', icon: '', check: false, tier: 'normal', words: '', own: '', preset: '', task: '', context: '' };
}

function editCustom(stage: CustomStage): void {
  error = null;
  custom = {
    original: stage.name, name: stage.name, step: stage.step, icon: stage.icon ?? '', check: !!stage.check, tier: stage.tier ?? 'normal',
    words: stage.words.join(', '), own: stage.own ?? '', preset: stage.preset ?? '', task: stage.task, context: stage.context ?? '',
  };
}

function customFromDraft(value: CustomDraft): CustomStage {
  return {
    name: value.name.trim(),
    step: value.step,
    words: value.words.split(/[,\s]+/).map((word) => word.trim().toLowerCase()).filter(Boolean),
    own: value.own.trim() || null,
    preset: value.preset || null,
    task: value.task,
    context: value.context.trim() || null,
    check: value.check,
    icon: value.icon.trim() || null,
    tier: value.tier,
  };
}

async function saveCustom(): Promise<void> {
  if (!custom || saving !== null) return;
  const stage = customFromDraft(custom);
  const list = [...customStages];
  const at = custom.original ? list.findIndex((item) => item.name === custom!.original) : -1;
  const next = at >= 0 ? list.map((item, index) => (index === at ? stage : item)) : [...list, stage];
  if (await apply({ customStages: next }, 'custom')) custom = null;
}

async function removeCustom(stage: CustomStage): Promise<void> {
  if (await apply({ customStages: customStages.filter((item) => item.name !== stage.name) }, 'custom')) {
    if (open === stage.name) open = null;
    if (custom?.original === stage.name) custom = null;
  }
}
</script>

<Card as="section" aria-label="OpenSpec stages" icon="workflow" title="Stages">
  {#snippet actions()}
    {#if saving || stageChoices.busy}<Spinner size={11} /><span class="ws-faint small" role="status">Saving…</span>{/if}
  {/snippet}
  <p class="ws-faint small">
    What each stage starts with, for every OpenSpec workspace: its persona, model, effort and context here, and its
    prompt and skill under its name. A stage without an edit uses the default prompt that ships with howlness.
  </p>
  {#if error}<div class="os-banner err small" role="alert">{error}</div>{/if}
  {#if stageChoices.error}<div class="os-banner err small" role="alert">{stageChoices.error}</div>{/if}

  {#if (loading && !config) || (!stageChoices.data && !stageChoices.error && config)}
    <Loading what="the stages" />
  {:else if config}
    <div class="sc-groups">
      {#each groups as group (group.step)}
        <section class="sc-group" aria-label={`${group.step} stages`}>
          <div class="sc-row sc-head" aria-hidden="true">
            <h4 class="sc-step">{group.step}</h4>
            <span>Persona</span><span>Model</span><span>Effort</span><span>Context</span>
          </div>
          {#each group.stages as stage (stage.name)}
            {@const edited = config.templates[stage.name] !== undefined}
            <div class="sc-stage" class:open={open === stage.name}>
              <div class="sc-row">
                <button type="button" class="sc-stage-head" aria-expanded={open === stage.name} onclick={() => edit(stage)}>
                  <Icon name={open === stage.name ? 'chevron-down' : 'chevron-right'} size={12} />
                  <span class="sc-stage-name">{stage.name}</span>
                  {#if stage.custom}<Chip variant="count" title="A custom stage">custom</Chip>{/if}
                  {#if edited}<Chip variant="count" title="This stage uses an edited prompt">edited</Chip>{/if}
                  {#if stage.check}<span class="ws-faint small sc-stage-meta">check</span>{/if}
                </button>
                {#if stageChoices.data}
                  <StageChoiceCells {stage} global={stageChoices.data.stageSettings} {backend} {models} labelled onchange={(name, choice) => void stageChoices.save(name, choice)} />
                {/if}
              </div>
              {#if open === stage.name}
                <div class="sc-editor">
                  <Textarea rows={9} autosize maxRows={24} spellcheck="false" aria-label={`Prompt template for ${stage.name}`} bind:value={draft} bind:el={editor} class="os-textarea" />
                  <div class="sc-vars" role="group" aria-label="Insert a variable">
                    <span class="ws-faint small">Insert</span>
                    {#each config.variables as name (name)}
                      <button type="button" class="sc-var" onclick={() => insertVariable(name)}>{`{${name}}`}</button>
                    {/each}
                  </div>
                  <div class="sc-editor-foot">
                    <label class="sc-skill">
                      <span class="ws-faint small">Skill</span>
                      <Select
                        options={[
                          { value: '__auto', label: 'Automatic' },
                          { value: '', label: 'Plain session' },
                          ...config.skillOptions.map((name) => ({ value: name, label: name })),
                          ...(config.skills[stage.name] && !config.skillOptions.includes(config.skills[stage.name]!)
                            ? [{ value: config.skills[stage.name]!, label: config.skills[stage.name]! }]
                            : []),
                        ]}
                        value={skillValue(stage.name)}
                        onchange={(next) => void saveSkill(stage, next)}
                        ariaLabel={`Skill for ${stage.name}`}
                      />
                    </label>
                    <span class="grow"></span>
                    <input bind:this={picker} type="file" accept=".md,.markdown,.txt,text/plain,text/markdown" hidden onchange={(event) => void loadPromptFile(stage, event)} />
                    <Button size="sm" action="upload" disabled={saving !== null} title={`Load a prompt for ${stage.name} from a Markdown or text file`} onclick={() => picker?.click()}>Load from file…</Button>
                    {#if edited}
                      <Button size="sm" action="undo" disabled={saving !== null} onclick={() => void resetTemplate(stage)}>Reset to default</Button>
                    {/if}
                    <Button variant="primary" size="sm" disabled={saving !== null || !draft.trim() || draft === (config.templates[stage.name] ?? stage.template)} onclick={() => void saveTemplate(stage)}>
                      {#if saving === `tpl:${stage.name}`}<Spinner size={11} />{:else}<Icon name="save" size={11} />{/if}Save
                    </Button>
                  </div>
                  <small class="ws-faint sc-hint">
                    Variables in braces are filled in when the stage starts. An unknown placeholder is left as written.
                  </small>
                </div>
              {/if}
            </div>
          {/each}
        </section>
      {/each}
    </div>

    {#if config.shipped.length > 0}
      <section class="sc-section" aria-label="Optional stages">
        <div class="sc-section-head">
          <h4 class="sc-step">Optional stages</h4>
        </div>
        <p class="ws-faint small">Stages that ship with howlness. They apply to every OpenSpec workspace; turn off any you don't use.</p>
        {#each config.shipped as item (item.name)}
          <div class="sc-opt-row">
            <Switch checked={item.enabled} busy={saving === item.name} disabled={saving !== null || item.replaced} label={`${item.name} stage`} title={item.description} onchange={(next) => void toggleShipped(item, next)} />
            <span class="sc-opt-name"><Icon name={stageIconName(item.name) ?? FALLBACK_STAGE_ICON} size={12} /> {item.name}</span>
            {#if item.needs}<span class="ws-faint small">needs {item.needs}</span>{/if}
            {#if item.replaced}<span class="ws-faint small">a custom stage runs instead</span>{/if}
          </div>
          <p class="ws-faint small sc-opt-desc">{item.description}</p>
        {/each}
      </section>
    {/if}

    <section class="sc-section" aria-label="Custom stages">
      <div class="sc-section-head">
        <h4 class="sc-step">Custom stages</h4>
        <span class="grow"></span>
        <Button size="sm" icon="plus" disabled={saving !== null} onclick={() => { error = null; custom = blankCustom(); }}>Add stage</Button>
      </div>
      <p class="ws-faint small">A custom stage starts a session for a change like a built-in one: the same skill matching, variables, follow-ups and gates. It applies to every OpenSpec workspace.</p>
      {#if customStages.length === 0}
        <EmptyState line>No custom stages yet.</EmptyState>
      {:else}
        <ul class="sc-custom-list">
          {#each customStages as stage (stage.name)}
            <li class="sc-custom-item">
              {#if stage.icon}<span aria-hidden="true">{stage.icon}</span>{/if}
              <span class="sc-stage-name">{stage.name}</span>
              <span class="ws-faint small">{stage.step}{stage.check ? ' · check' : ''}{stage.preset ? ` · ${stage.preset}` : ''}</span>
              <span class="grow"></span>
              <Button size="sm" aria-label={`Edit ${stage.name}`} disabled={saving !== null} onclick={() => editCustom(stage)}><Icon name="pencil" size={11} />Edit</Button>
              <IconButton action="delete" label={`Delete ${stage.name}`} disabled={saving !== null} onclick={() => void removeCustom(stage)} />
            </li>
          {/each}
        </ul>
      {/if}

      {#if custom}
        <form class="sc-custom-form" aria-label={custom.original ? `Edit ${custom.original}` : 'New custom stage'} onsubmit={(event) => { event.preventDefault(); void saveCustom(); }}>
          <span class="sc-field-label">Name</span>
          <Input aria-label="Stage name" bind:value={custom.name} maxlength={40} required />
          <span class="sc-field-label">Step</span>
          <Select options={STEPS.map((step) => ({ value: step, label: step }))} value={custom.step} onchange={(next) => { custom!.step = next as OpenSpecStep; }} ariaLabel="Stage step" />
          <span class="sc-field-label">Icon</span>
          <Input aria-label="Stage icon" bind:value={custom.icon} maxlength={8} placeholder="an emoji (optional)" />
          <span class="sc-field-label">Kind</span>
          <Switch class="sc-check" bind:checked={custom.check} label="Code check" text="Runs in the Checks strip and goes out of date" />
          <span class="sc-field-label">Model tier</span>
          <Select options={[{ value: 'normal', label: 'normal' }, { value: 'strong', label: 'strong' }]} value={custom.tier} onchange={(next) => { custom!.tier = next as 'strong' | 'normal'; }} ariaLabel="Stage tier" />
          <span class="sc-field-label">Preset</span>
          <Select options={[{ value: '', label: 'Default preset' }, ...store.presets.map((preset) => ({ value: preset.id, label: preset.name }))]} value={custom.preset} onchange={(next) => { custom!.preset = next; }} ariaLabel="Stage preset" />
          <span class="sc-field-label">Skill words</span>
          <Input aria-label="Skill words" bind:value={custom.words} placeholder="sonarqube, quality (a skill whose name has one runs it)" />
          <span class="sc-field-label">Skill name</span>
          <Input aria-label="Skill name" bind:value={custom.own} placeholder="the skill to use when no name matches (optional)" />
          <span class="sc-field-label sc-span">Prompt template · variables: {config.variables.map((name) => `{${name}}`).join(' ')}</span>
          <Textarea rows={8} aria-label="Stage prompt template" bind:value={custom.task} required class="os-textarea sc-span" />
          <span class="sc-field-label sc-span">Follow-up context (where its earlier work lives, optional)</span>
          <Textarea rows={2} aria-label="Stage follow-up context" bind:value={custom.context} class="os-textarea sc-span" />
          <div class="sc-custom-actions sc-span">
            <span class="ws-faint small">Saved for every OpenSpec workspace</span>
            <span class="grow"></span>
            <Button disabled={saving !== null} onclick={() => (custom = null)}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={saving !== null || !custom.name.trim() || !custom.task.trim()}>
              {#if saving === 'custom'}<Spinner size={11} />{:else}<Icon name="save" size={11} />{/if}Save stage
            </Button>
          </div>
        </form>
      {/if}
    </section>
  {:else if !error}
    <p class="ws-faint small">Could not read the OpenSpec configuration.</p>
  {/if}
</Card>

<style>
  .sc-groups { display: flex; flex-direction: column; gap: 10px; container: stages / inline-size; }
  .sc-group { display: flex; flex-direction: column; gap: 2px; }
  .sc-step { margin: 4px 0 2px; font-size: .78em; font-weight: 600; color: var(--faint); }
  .sc-row { display: grid; grid-template-columns: minmax(150px, 1.2fr) repeat(4, minmax(0, 1fr)); gap: 8px; align-items: center; min-width: 0; padding: 2px 6px; }
  .sc-head { font-size: var(--type-hint); color: var(--muted); }
  .sc-head .sc-step { margin: 0; font-size: inherit; }
  .sc-stage { border: 1px solid transparent; border-radius: var(--radius-sm, 4px); }
  .sc-stage.open { border-color: var(--border); background: var(--surface-field); }
  .sc-stage-head { display: flex; align-items: center; gap: 7px; min-width: 0; min-height: 30px; padding: 3px 4px; border: 0; border-radius: var(--radius-sm, 4px); background: transparent; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
  .sc-stage-head:hover { background: var(--surface-hover); }
  .sc-stage-head:focus-visible { outline: 1px solid var(--primary); outline-offset: -1px; }
  .sc-stage-name { font-weight: 600; font-size: .95em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .sc-stage-head :global(.ws-count), .sc-stage-meta { flex: none; }
  .sc-stage-meta { font-family: var(--sans); font-size: .78em; white-space: nowrap; }
  .sc-editor { display: flex; flex-direction: column; gap: 6px; padding: 4px 8px 8px 24px; min-width: 0; }
  .sc-vars { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
  .sc-var { padding: 1px 5px; border: 1px solid var(--border); border-radius: 3px; background: transparent; color: var(--muted); font: .78em var(--mono); cursor: pointer; }
  .sc-var:hover { border-color: var(--primary); color: var(--text); }
  .sc-editor-foot { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
  .sc-skill { display: inline-flex; align-items: center; gap: 5px; min-width: 0; }
  .sc-skill :global(.select) { min-width: 150px; }
  .sc-hint { line-height: 1.4; }
  .sc-section { display: flex; flex-direction: column; gap: 4px; padding-top: 8px; border-top: 1px solid var(--border); }
  .sc-section-head { display: flex; align-items: center; gap: 8px; }
  .sc-section-head .sc-step { margin: 0; }
  .sc-opt-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 2px 0; font-size: .95em; cursor: pointer; }
  .sc-opt-name { font-weight: 600; }
  .sc-opt-desc { margin: 0 0 3px 22px; line-height: 1.4; }
  .sc-custom-list { list-style: none; margin: 2px 0 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
  .sc-custom-item { display: flex; align-items: center; gap: 6px; padding: 3px 6px; border: 1px solid var(--border); }
  .sc-custom-form { display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 6px 8px; align-items: center; margin-top: 4px; padding: 8px; border: 1px solid var(--border-strong); }
  .sc-field-label { font-size: .82em; font-weight: 600; color: var(--muted); }
  .sc-custom-form :global(.sc-span) { grid-column: 1 / -1; }
  .sc-custom-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
  @container stages (max-width: 760px) {
    .sc-row { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .sc-stage-head { grid-column: 1 / -1; }
    .sc-head > span { display: none; }
  }
  @container stages (max-width: 480px) {
    .sc-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (max-width: 640px) {
    .sc-custom-form { grid-template-columns: minmax(0, 1fr); }
    .sc-custom-form .sc-field-label { margin-bottom: -4px; }
    .sc-editor { padding-left: 8px; }
  }
</style>
