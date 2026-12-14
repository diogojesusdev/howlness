<script lang="ts">
import PromptEditor from './PromptEditor.svelte';
import type { RefScope } from '../refInfo.svelte';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import Button from '../ui/Button.svelte';
import type { AttachmentRef, Question, QuestionAnswer } from '@howlness/protocol';
import { MAX_ATTACHMENTS } from '../attachments';
import { answerDraft, questionWizard, type InputDraft } from '../drafts.svelte';
import { findSecret } from '../secretDetect';
import { splitQuestionBody } from '../questionBody';
import { store } from '../store.svelte';
import AttachmentChips from './AttachmentChips.svelte';
import PromptText from './PromptText.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import Pickers from './Pickers.svelte';
import SecretsButton from './SecretsButton.svelte';
import SecretWarning from './SecretWarning.svelte';
import Spinner from './Spinner.svelte';

let {
  questions,
  sessionId,
  onSave,
  onSubmit,
  onDecide,
  onDismiss,
}: {
  /** One ask_user call: a single question, or a batch the user answers one by one. */
  questions: Question[];
  sessionId: string;
  /** Keeps the answers so far without submitting, when the user moves between questions. */
  onSave: (answers: QuestionAnswer[]) => Promise<void> | void;
  /** Submits the whole call: the agent gets one result holding every answer. */
  onSubmit: (answers: QuestionAnswer[]) => Promise<void> | void;
  onDecide: () => Promise<void> | void;
  onDismiss: () => Promise<void> | void;
} = $props();

const total = $derived(questions.length);
/** A lone question looks and behaves exactly as it always did; several become a wizard. */
const single = $derived(total === 1);
/** The call's identity: the wizard position belongs to it, and survives a session switch. */
const batchKey = $derived(questions[0].batchId ?? questions[0].id);
const wizard = $derived(questionWizard(sessionId, batchKey));
const step = $derived(Math.max(0, Math.min(wizard.step, total - 1)));
const current = $derived(questions[step]);
const draft = $derived(answerDraft(sessionId, current.id));
/** Where references in an answer are looked up: this session's workspace. Answers carry no numbered attachments to name. */
const refScope: RefScope = {
  get scopeId() { return store.scopeId; },
  get sessionId() { return sessionId; },
  get attachments() { return []; },
};
const content = $derived(splitQuestionBody(current.question));
// An answer can be attachments with no text, so the timestamp is the reliable flag.
const answered = $derived(!!current.answeredAt);
// The user stopped the turn instead of answering: the card stays as a record, without controls.
const dismissed = $derived(!!current.dismissedAt);
const settled = $derived(questions.every((item) => item.answeredAt || item.dismissedAt));
const batchAnswered = $derived(questions.every((item) => item.answeredAt));
/** How many of the batch's questions have something typed for them, for the Submit button. */
const answeredCount = $derived(questions.filter((item) => {
  const answer = answerDraft(sessionId, item.id);
  return answer.text.trim().length > 0 || answer.attachments.length > 0;
}).length);

let dragOver = $state(false);
let card = $state<HTMLElement | undefined>();
/** The config pickers are folded away while a question is open: they are one click off, not a second card of controls. */
let settingsOpen = $state(false);
let fileInput = $state<HTMLInputElement | undefined>();
let busy = $state<'answer' | 'decide' | 'dismiss' | null>(null);

/** The value the user said is not a secret, so the warning does not come back for it. */
let notSecret = $state<string | null>(null);
const found = $derived(findSecret(draft.text));
const leak = $derived(found && found.value !== notSecret ? found : null);

/** The answers as they stand: what each question of the call has, attachments included. */
function answers(items: Question[]): QuestionAnswer[] {
  return items.map((item) => {
    const answer = answerDraft(sessionId, item.id);
    return { questionId: item.id, answer: answer.text.trim(), attachments: [...answer.attachments] };
  });
}

function clearDrafts(draftsToClear: InputDraft[], stepState: { step: number }): void {
  for (const draft of draftsToClear) draft.clear();
  stepState.step = 0;
}

// A draft the engine kept (the app was reloaded mid-batch) comes back with its question.
$effect(() => {
  const saved = current.draftAnswer?.trim() ?? '';
  if (saved && !draft.text) draft.text = saved;
});

/** The secret is stored; the answer keeps a reference to it instead of the value. */
function stored(name: string) {
  const secret = leak;
  if (!secret) return;
  draft.text = draft.text.split(secret.value).join(`$${name}`);
  notSecret = secret.value;
}

// A question that appears (or the next one of a batch) comes into view and takes the keyboard: the first option when it
// has some, else the answer box.
$effect(() => {
  void current.id;
  if (!card || settled) return;
  const root = card;
  const frame = requestAnimationFrame(() => {
    root.scrollIntoView({ block: 'nearest' });
    root.querySelector<HTMLElement>('.hl-ask-choice, [data-prompt-editor]')?.focus({ preventScroll: true });
  });
  return () => cancelAnimationFrame(frame);
});

async function addFiles(list: FileList | File[] | null): Promise<void> {
  if (!list || settled || busy) return;
  const current = draft;
  try {
    await current.addFiles(list);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function submit() {
  // The card unmounts as soon as the answers land, so what the cleanup needs is captured before the await:
  // reading the props afterwards finds a destroyed component.
  const items = questions;
  const drafts = items.map((item) => answerDraft(sessionId, item.id));
  const stepState = wizard;
  const text = draft.text.trim();
  if (single && !text && draft.attachments.length === 0) return;
  if (leak || draft.uploading || busy !== null) return;
  busy = 'answer';
  try {
    await onSubmit(answers(items));
    clearDrafts(drafts, stepState);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}

/** Back and Next: keep what is typed for this question, then move. A secret cannot be kept on the engine. */
async function go(next: number): Promise<void> {
  if (busy !== null || draft.uploading || leak) return;
  const target = Math.max(0, Math.min(next, total - 1));
  if (target === step) return;
  const items = questions;
  busy = 'answer';
  try {
    await onSave(answers(items));
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
  wizard.step = target;
}

async function decide() {
  const items = questions;
  const drafts = items.map((item) => answerDraft(sessionId, item.id));
  const stepState = wizard;
  busy = 'decide';
  try {
    await onDecide();
    clearDrafts(drafts, stepState);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}

async function dismiss() {
  const items = questions;
  const drafts = items.map((item) => answerDraft(sessionId, item.id));
  const stepState = wizard;
  busy = 'dismiss';
  try {
    await onDismiss();
    clearDrafts(drafts, stepState);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}
</script>

<div class="hl-ask" class:drag={dragOver} class:settled bind:this={card}
  role="group" aria-label={single ? 'Question from the agent' : `Questions from the agent (${step + 1} of ${total})`}
  ondragover={(event) => {
    if (settled) return;
    event.preventDefault();
    dragOver = true;
  }}
  ondragleave={() => (dragOver = false)}
  ondrop={(event) => {
    if (settled) return;
    event.preventDefault();
    dragOver = false;
    void addFiles(event.dataTransfer?.files ?? null);
  }}
  onpaste={(event) => {
    if (settled) return;
    const files = [...(event.clipboardData?.files ?? [])];
    if (files.length) {
      event.preventDefault();
      void addFiles(files);
    }
  }}>
  <div class="hl-ask-tag">
    <Icon name={answered ? 'circle-check' : dismissed ? 'circle-x' : 'message-circle-question'} size={13} />
    {#if single}
      {#if answered}
        Answered{current.answeredBy ? ` by ${current.answeredBy.title}` : ''}
      {:else if dismissed}
        Dismissed
      {:else if current.askedOf}
        Asked of {current.askedOf.title}
      {:else}
        Question for you
      {/if}
    {:else if settled && batchAnswered}
      Answered · {total} questions
    {:else if settled}
      Dismissed · {total} questions
    {:else}
      Question {step + 1} of {total}
    {/if}
    {#if single && current.ref}<span class="ws-faint">· {current.ref}</span>{/if}
  </div>
  {#if settled}
    {#if single}
      {#if answered}
        <div class="hl-ask-context"><Icon name="check" size={13} /> <strong>{current.answeredBy ? `${current.answeredBy.title} answered:` : 'Answer:'}</strong> {#if current.answer}<PromptText text={current.answer} />{:else}Attachments only{/if}</div>
        {#if current.answerAttachments?.length}
          <div class="hl-chips">
            <AttachmentChips files={current.answerAttachments} />
          </div>
        {/if}
      {:else}
        <div class="hl-ask-context">The turn was stopped before an answer.</div>
      {/if}
    {:else if batchAnswered}
      <ol class="hl-ask-results">
        {#each questions as item}
          <li>
            <span class="hl-ask-results-q"><Markdown text={item.question} /></span>
            <span class="hl-ask-results-a"><Icon name="check" size={12} /> {#if item.answer}<PromptText text={item.answer} />{:else}{item.answerAttachments?.length ? 'Attachments only' : 'Left blank'}{/if}</span>
          </li>
        {/each}
      </ol>
    {:else}
      <div class="hl-ask-context">The turn was stopped before an answer.</div>
    {/if}
  {:else}
    <!-- Only the explanation scrolls: the question, its options and the buttons stay in view. -->
    <div class="hl-ask-scroll">
    {#if single && current.askedOf}
      <div class="hl-ask-context">It asked <strong>{current.askedOf.title}</strong>, which can answer it; you can answer it here too.</div>
    {/if}
    {#if current.context}
      <div class="hl-ask-context"><Markdown text={current.context} /></div>
    {/if}
    {#if content.body}
      <div class="hl-ask-context"><Markdown text={content.body} /></div>
    {/if}
    </div>
    <div class="hl-ask-q"><Markdown text={content.ask} /></div>

    {#if current.choices.length > 0}
      <div class="hl-ask-choices" role="radiogroup" aria-label="Choices">
        {#each current.choices as item, index (item.label)}
          <button type="button" role="radio" disabled={busy !== null} aria-checked={draft.choice === index} class="hl-ask-choice" class:on={draft.choice === index}
            onclick={() => { draft.choice = index; draft.text = item.label; }}>
            <span class="hl-ask-choice-head">
              <span class="hl-ask-choice-mark"><Icon name={draft.choice === index ? 'circle-check' : 'circle-dot'} size={14} /></span>
              {item.label}{index === 0 && !/recommended/i.test(item.label) ? ' · recommended' : ''}
            </span>
            {#if item.description}<small>{item.description}</small>{/if}
          </button>
        {/each}
      </div>
    {/if}

    {#if draft.attachments.length > 0 || draft.uploading}
      <div class="hl-chips">
        <AttachmentChips files={draft.attachments} onRemove={(file) => (draft.attachments = draft.attachments.filter((item) => item.id !== file.id))} />
        {#if draft.uploading}<Chip><Spinner size={10} />uploading…</Chip>{/if}
      </div>
    {/if}
    {#if draft.uploadNote}<div class="hl-ask-note">{draft.uploadNote}</div>{/if}

    {#if settingsOpen}<div class="hl-ask-pickers"><Pickers compact answer /></div>{/if}

    <div class="hl-ask-row">
      <div class="hl-ask-editor ws-setup-input" class:is-busy={busy !== null}>
        <PromptEditor bind:value={draft.text} scope={refScope} placeholder={current.choices.length ? 'Pick a suggestion to edit it, or type your own answer…' : 'Type an answer…'} label="Answer"
          onsubmit={() => { if (single || step === total - 1) void submit(); else void go(step + 1); }} />
      </div>
      <input bind:this={fileInput} type="file" hidden multiple
        onchange={(event) => { void addFiles(event.currentTarget.files); event.currentTarget.value = ''; }} />
      <IconButton icon="paperclip" label="Attach images or documents" disabled={busy !== null || draft.uploading || draft.attachments.length >= MAX_ATTACHMENTS} onclick={() => fileInput?.click()} busy={draft.uploading} />
      <SecretsButton disabled={busy !== null} />
      <IconButton icon="sliders" label={settingsOpen ? 'Hide the agent settings' : 'Agent settings: model, effort, mode…'} pressed={settingsOpen} onclick={() => (settingsOpen = !settingsOpen)} />
    </div>
    {#if leak}
      {#key leak.value}
        <SecretWarning found={leak} onStore={stored} onIgnore={() => (notSecret = leak?.value ?? null)} />
      {/key}
    {/if}

    {#if single}
      <div class="hl-ask-actions">
        <Button class={`ws-btn-amber ${busy === 'answer' ? 'is-busy' : ''}`} disabled={busy !== null || (!draft.text.trim() && draft.attachments.length === 0) || draft.uploading || !!leak} onclick={submit}>
          {#if busy === 'answer'}<Spinner size={11} />{:else}<Icon name="send" size={13} />{/if}
          {busy === 'answer' ? 'Sending…' : 'Send answer'}
        </Button>
        <Button class={` ${busy === 'decide' ? 'is-busy' : ''}`} disabled={busy !== null || draft.uploading} title="Let the agent decide this one and carry on" onclick={decide}>
          {#if busy === 'decide'}<Spinner size={11} />{:else}<Icon name="sparkles" size={13} />{/if}
          Let the agent decide
        </Button>
        <Button size="sm" class={` ${busy === 'dismiss' ? 'is-busy' : ''}`} disabled={busy !== null || draft.uploading} title="Dismiss and stop this turn" onclick={dismiss}>
          {#if busy === 'dismiss'}<Spinner size={11} />{:else}<Icon name="x" size={12} />{/if}
          Dismiss and stop
        </Button>
      </div>
    {:else}
      <div class="hl-ask-actions">
        {#if step > 0}
          <Button size="sm" disabled={busy !== null || draft.uploading} title="Back to the previous question, keeping this answer" onclick={() => void go(step - 1)}>
            <Icon name="arrow-left" size={12} /> Back
          </Button>
        {/if}
        {#if step < total - 1}
          <Button class={`ws-btn-amber ${busy === 'answer' ? 'is-busy' : ''}`} disabled={busy !== null || draft.uploading || !!leak} title="Next question; this answer is kept and can still change" onclick={() => void go(step + 1)}>
            {#if busy === 'answer'}<Spinner size={11} />{:else}<Icon name="arrow-right" size={13} />{/if}
            Next
          </Button>
        {:else}
          <Button class={`ws-btn-amber ${busy === 'answer' ? 'is-busy' : ''}`} disabled={busy !== null || draft.uploading || !!leak}
            title={answeredCount === total ? 'Send every answer to the agent' : `Send the answers; the ${total - answeredCount} unanswered question${total - answeredCount === 1 ? '' : 's'} reach the agent as left blank`}
            onclick={submit}>
            {#if busy === 'answer'}<Spinner size={11} />{:else}<Icon name="send" size={13} />{/if}
            {busy === 'answer' ? 'Sending…' : answeredCount === total ? 'Submit answers' : `Submit (${answeredCount} of ${total} answered)`}
          </Button>
        {/if}
        <Button class={` ${busy === 'decide' ? 'is-busy' : ''}`} disabled={busy !== null || draft.uploading} title="Let the agent decide every question and carry on" onclick={decide}>
          {#if busy === 'decide'}<Spinner size={11} />{:else}<Icon name="sparkles" size={13} />{/if}
          Let the agent decide
        </Button>
        <Button size="sm" class={` ${busy === 'dismiss' ? 'is-busy' : ''}`} disabled={busy !== null || draft.uploading} title="Dismiss the questions and stop this turn" onclick={dismiss}>
          {#if busy === 'dismiss'}<Spinner size={11} />{:else}<Icon name="x" size={12} />{/if}
          Dismiss and stop
        </Button>
      </div>
      {#if step === total - 1 && answeredCount < total}
        <div class="hl-ask-note">Questions left blank are reported to the agent as left blank.</div>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .hl-ask-choice-head { display: flex; align-items: center; gap: 5px; }
  .hl-ask-choice-mark { color: var(--faint); }
  .hl-ask-choice.on .hl-ask-choice-mark { color: var(--warn); }
  .hl-ask-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
  .hl-ask-pickers { display: flex; min-width: 0; }
  .hl-ask.drag { border-color: var(--primary); }
  .hl-ask-note { font: 11px var(--mono); color: var(--warn); }
  .hl-ask-results { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
  .hl-ask-results li { display: flex; flex-direction: column; gap: 2px; }
  .hl-ask-results-q { font-weight: 600; }
  .hl-ask-results-a { display: flex; align-items: center; gap: 4px; color: var(--muted, var(--faint)); }
</style>
