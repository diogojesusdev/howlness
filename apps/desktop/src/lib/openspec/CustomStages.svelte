<script lang="ts">
import Input from '../ui/Input.svelte';
import Textarea from '../ui/Textarea.svelte';
import Select from '../ui/Select.svelte';
import Button from '../ui/Button.svelte';
import type { CustomStage, OpenSpecStep } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import Spinner from '../components/Spinner.svelte';
import { exportStagesJson, importStages, openspec } from './openspec.svelte';
import './extras.css';

/**
 * Custom stages: this folder's own and the library every folder gets. Each is
 * a prompt template that starts a tagged session like a built-in stage
 * (`check` makes it a code check in the Checks strip). Stages can be shared as
 * JSON (copy, paste or open a file), and MAI Workstation's SonarQube and Local
 * env stages come as examples to import.
 */
let { scopeId }: { scopeId: string } = $props();

const STEPS: OpenSpecStep[] = ['Propose', 'Apply', 'Archive'];
type Target = 'scope' | 'library';
interface Draft {
  target: Target;
  /** The name it had before this edit (null: a new stage). */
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

const settings = $derived(openspec.settings);
let draft = $state<Draft | null>(null);
let busy = $state<string | null>(null);
let error = $state<string | null>(null);
let importText = $state('');
let importTarget = $state<Target>('scope');
let copied = $state<string | null>(null);

const listOf = (target: Target): CustomStage[] => (target === 'library' ? settings?.library : settings?.scope.customStages) ?? [];

function blank(target: Target): Draft {
  return { target, original: null, name: '', step: 'Apply', icon: '', check: false, tier: 'normal', words: '', own: '', preset: '', task: '', context: '' };
}

function edit(stage: CustomStage, target: Target) {
  error = null;
  draft = {
    target, original: stage.name, name: stage.name, step: stage.step, icon: stage.icon ?? '', check: !!stage.check, tier: stage.tier ?? 'normal',
    words: stage.words.join(', '), own: stage.own ?? '', preset: stage.preset ?? '', task: stage.task, context: stage.context ?? '',
  };
}

const fromDraft = (value: Draft): CustomStage => ({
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
});

async function saveList(target: Target, stages: CustomStage[]) {
  await openspec.saveSettings(target === 'library' ? { library: stages } : { customStages: stages });
}

async function run(key: string, task: () => Promise<void>) {
  busy = key;
  error = null;
  try {
    await task();
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure);
  } finally {
    busy = null;
  }
}

const save = () => run('save', async () => {
  if (!draft) return;
  const stage = fromDraft(draft);
  const list = listOf(draft.target);
  const at = draft.original ? list.findIndex((item) => item.name === draft!.original) : -1;
  const next = at >= 0 ? list.map((item, index) => (index === at ? stage : item)) : [...list, stage];
  await saveList(draft.target, next);
  draft = null;
});

const remove = (stage: CustomStage, target: Target) => run(`rm:${target}:${stage.name}`, () => saveList(target, listOf(target).filter((item) => item.name !== stage.name)));

const runImport = (json: string, target: Target, key = 'import') => run(key, async () => {
  openspec.settings = await importStages(scopeId, json, target);
  if (key === 'import') importText = '';
});

async function readFile(event: Event & { currentTarget: HTMLInputElement }) {
  const file = event.currentTarget.files?.[0];
  if (!file) return;
  importText = await file.text();
  event.currentTarget.value = '';
}

async function copy(key: string, stages: CustomStage[]) {
  try {
    await navigator.clipboard.writeText(exportStagesJson(stages));
    copied = key;
    setTimeout(() => { if (copied === key) copied = null; }, 1500);
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  }
}
</script>

{#snippet list(target: Target, title: string, hint: string)}
  {@const stages = listOf(target)}
  <div class="os-custom" role="group" aria-label={title}>
    <div class="os-custom-actions">
      <strong class="small">{title}</strong>
      <span class="ws-faint small">{hint}</span>
      <span class="grow"></span>
      {#if stages.length}
        <Button size="sm" title="Copy these stages as JSON to share them" onclick={() => void copy(target, stages)}>
          <Icon name={copied === target ? 'check' : 'copy'} size={11} />{copied === target ? 'Copied' : 'Export'}
        </Button>
      {/if}
      <Button size="sm" onclick={() => { error = null; draft = blank(target); }}><Icon name="plus" size={11} />Add stage</Button>
    </div>
    {#if stages.length === 0}
      <p class="ws-faint small">None yet.</p>
    {:else}
      <ul class="os-custom-list">
        {#each stages as stage (stage.name)}
          <li class="os-custom-item">
            {#if stage.icon}<span aria-hidden="true">{stage.icon}</span>{/if}
            <span class="os-set-name">{stage.name}</span>
            <span class="ws-faint small">{stage.step}{stage.check ? ' · check' : ''}{stage.preset ? ` · ${stage.preset}` : ''}</span>
            <span class="grow"></span>
            <Button size="sm" aria-label={`Edit ${stage.name}`} onclick={() => edit(stage, target)}><Icon name="pencil" size={11} />Edit</Button>
            <IconButton icon="trash" label="Delete" disabled={busy !== null} onclick={() => void remove(stage, target)} />
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{/snippet}

{#if settings}
  <div class="os-set-block os-custom">
    <h4>Custom stages</h4>
    <p class="ws-faint small">A custom stage starts a session for a change like the built-in ones: the same skill matching, template variables, follow-ups and gates.
      A <em>check</em> runs once there is code (tasks.md) and shows in the Checks strip, out of date when the code changes. A folder stage replaces a library stage of the same name.</p>
    {@render list('scope', 'This folder', 'only here')}
    {@render list('library', 'Every folder', 'settings library')}

    {#if draft}
      <form class="os-custom-form" aria-label={draft.original ? `Edit ${draft.original}` : 'New custom stage'} onsubmit={(event) => { event.preventDefault(); void save(); }}>
        <span class="os-field-label">Name</span>
        <Input aria-label="Stage name" bind:value={draft.name} maxlength={40} required />
        <span class="os-field-label">Step</span>
        <Select options={[...STEPS.map((step) => ({ value: step, label: step }))]} value={draft.step} onchange={(next) => { draft!.step = next as NonNullable<typeof draft>['step']; }} ariaLabel="Stage step" />
        <span class="os-field-label">Icon</span>
        <Input aria-label="Stage icon" bind:value={draft.icon} maxlength={8} placeholder="an emoji (optional)" />
        <span class="os-field-label">Kind</span>
        <label class="small"><input type="checkbox" aria-label="Code check" bind:checked={draft.check} /> Code check (Checks strip, goes out of date)</label>
        <span class="os-field-label">Model tier</span>
        <Select options={[{ value: 'normal', label: 'normal' }, { value: 'strong', label: 'strong' }]} value={draft.tier} onchange={(next) => { draft!.tier = next as NonNullable<typeof draft>['tier']; }} ariaLabel="Stage tier" />
        <span class="os-field-label">Preset</span>
        <Select options={[{ value: '', label: 'Default preset' }, ...store.presets.map((preset) => ({ value: preset.id, label: preset.name }))]} value={draft.preset} onchange={(next) => { draft!.preset = next as NonNullable<typeof draft>['preset']; }} ariaLabel="Stage preset" />
        <span class="os-field-label">Skill words</span>
        <Input aria-label="Skill words" bind:value={draft.words} placeholder="sonarqube, quality (a skill whose name has one runs it)" />
        <span class="os-field-label">Skill name</span>
        <Input aria-label="Skill name" bind:value={draft.own} placeholder="the skill to use when no name matches (optional)" />
        <span class="os-field-label os-span">Prompt template · variables: {settings.variables.map((name) => `{${name}}`).join(' ')}</span>
        <Textarea rows={8} aria-label="Stage prompt template" bind:value={draft.task} required class="os-textarea os-span" />
        <span class="os-field-label os-span">Follow-up context (where its earlier work lives, optional)</span>
        <Textarea rows={2} aria-label="Stage follow-up context" bind:value={draft.context} class="os-textarea os-span" />
        <div class="os-custom-actions os-span">
          <span class="ws-faint small">{draft.target === 'library' ? 'Saved for every folder' : 'Saved for this folder'}</span>
          <span class="grow"></span>
          <Button onclick={() => (draft = null)}>Cancel</Button>
          <Button variant="save" type="submit" disabled={busy !== null || !draft.name.trim() || !draft.task.trim()}>
            {#if busy === 'save'}<Spinner size={11} />{:else}<Icon name="save" size={11} />{/if}Save stage
          </Button>
        </div>
      </form>
    {/if}

    <div class="os-custom" role="group" aria-label="Import stages">
      <div class="os-custom-actions">
        <strong class="small">Import</strong>
        <span class="grow"></span>
        {#each settings.examples as example (example.name)}
          <Button size="sm" disabled={busy !== null} title={`Add MAI Workstation's ${example.name} stage to this folder (edit it after)`} onclick={() => void runImport(exportStagesJson([example]), 'scope', `example:${example.name}`)}>
            {#if busy === `example:${example.name}`}<Spinner size={10} />{:else if example.icon}<span aria-hidden="true">{example.icon}</span>{/if}{example.name} example
          </Button>
        {/each}
      </div>
      <Textarea rows={3} aria-label="Stages JSON to import" placeholder="Paste exported stages (JSON), or open a file" bind:value={importText} class="os-textarea" />
      <div class="os-custom-actions">
        <label class="ws-btn-tiny"><Icon name="upload" size={11} />Open file<input type="file" accept=".json,application/json" hidden onchange={(event) => void readFile(event)} /></label>
        <Select options={[{ value: 'scope', label: 'into this folder' }, { value: 'library', label: 'into every folder' }]} value={importTarget} onchange={(next) => { importTarget = next as typeof importTarget; }} ariaLabel="Import into" />
        <span class="grow"></span>
        <Button disabled={busy !== null || !importText.trim()} onclick={() => void runImport(importText, importTarget)}>
          {#if busy === 'import'}<Spinner size={11} />{/if}Import
        </Button>
      </div>
    </div>
    {#if error}<div class="os-banner err small" role="alert">{error}</div>{/if}
  </div>
{/if}
