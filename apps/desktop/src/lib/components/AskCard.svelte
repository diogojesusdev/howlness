<script lang="ts">
import PromptEditor from './PromptEditor.svelte';
import type { RefScope } from '../refInfo.svelte';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import Button from '../ui/Button.svelte';
import Input from '../ui/Input.svelte';
import type { Question, QuestionAnswer } from '@howlness/protocol';
import { knownAttachments, MAX_ATTACHMENTS } from '../attachments';
import { answerDraft, questionWizard, type InputDraft } from '../drafts.svelte';
import { findSecret } from '../secretDetect';
import { splitQuestionBody } from '../questionBody';
import { answeredChoiceLabels, choiceText, composeAnswer } from '../askAnswer';
import { chatStore } from '../store.svelte';
const store = chatStore();
import AttachmentChips from './AttachmentChips.svelte';
import PromptText from './PromptText.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import RichMessage from './rich/RichMessage.svelte';
import Pickers from './Pickers.svelte';
import SecretsButton from './SecretsButton.svelte';
import SecretWarning from './SecretWarning.svelte';
import Spinner from './Spinner.svelte';

let {
  questions,
  sessionId,
  inline = false,
  onSave,
  onSubmit,
  onDecide,
  onDismiss,
}: {
  /** One ask_user call: a single question, or a batch the user answers one by one. */
  questions: Question[];
  sessionId: string;
  /** Shown outside the session's own chat, in a narrow column: no agent settings (those are of the session on screen), a short hint. */
  inline?: boolean;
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
/**
 * Where references in an answer are looked up: this session's workspace, plus the files attached to this answer, the
 * ones waiting in the queue and the ones sent earlier in the session (their numbers are the session's, so "#2" means
 * the same file everywhere).
 */
const known = $derived.by(() => {
  const mine = store.sessionId === sessionId;
  return knownAttachments(
    draft.attachments,
    mine ? store.queueItems.flatMap((item) => item.attachments ?? []) : [],
    mine ? store.timeline.flatMap((item) => (item.kind === 'user' ? item.attachments ?? [] : [])) : [],
  );
});
const refScope: RefScope = {
  get scopeId() { return store.scopeId; },
  get sessionId() { return sessionId; },
  get attachments() { return known; },
};
const content = $derived(splitQuestionBody(current.question));
// An answer can be attachments with no text, so the timestamp is the reliable flag.
const answered = $derived(!!current.answeredAt);
// The user stopped the turn instead of answering: the card stays as a record, without controls.
const dismissed = $derived(!!current.dismissedAt);
const settled = $derived(questions.every((item) => item.answeredAt || item.dismissedAt));
const batchAnswered = $derived(questions.every((item) => item.answeredAt));
/** What a question's draft says to the agent: the ticked choices and the note typed on top of them. */
function composed(item: Question): string {
  const answer = answerDraft(sessionId, item.id);
  return composeAnswer({ choices: item.choices, picks: answer.picks, edits: answer.edits, text: answer.text });
}
/** How many of the batch's questions have something for them (a choice, text or a file), for the Submit button. */
const answeredCount = $derived(questions.filter((item) => composed(item).length > 0 || answerDraft(sessionId, item.id).attachments.length > 0).length);
/** Whether the question being answered has anything to send. */
const preview = $derived(content.ask.replace(/[*_`#>[\]]/g, '').replace(/\s+/g, ' ').trim());
const hasAnswer = $derived(composed(current).length > 0 || draft.attachments.length > 0);
/** The choice labels a settled single question's answer picked, to mark the read-only choices. */
const pickedLabels = $derived(answeredChoiceLabels(current.answer));
/** Several choices can be ticked when the agent said they can apply together. */
const multiple = $derived(!!current.multiple && current.choices.length > 1);
/** The choice marked "recommended": the one the agent named, else the first; none when it recommended none. */
const recommendedIndex = $derived(current.recommended === undefined ? 0 : current.recommended);

let dragOver = $state(false);
/** A settled single question opens its disclosure only when clicked; collapsed it keeps today's one-line look. */
let showQuestion = $state(false);
let card = $state<HTMLElement | undefined>();
/** The config pickers are folded away while a question is open: they are one click off, not a second card of controls. */
let fileInput = $state<HTMLInputElement | undefined>();
let busy = $state<'answer' | 'decide' | 'dismiss' | null>(null);
/** The choice being reworded inline, and the box it is typed in. */
/** Folded to its header so the chat above can be read before answering; the draft stays as it is. */
let collapsed = $state(false);
let editing = $state<number | null>(null);
let editValue = $state('');
let editInput = $state<HTMLInputElement | undefined>();

/** The value the user said is not a secret, so the warning does not come back for it. */
let notSecret = $state<string | null>(null);
const found = $derived(findSecret(composed(current)));
const leak = $derived(found && found.value !== notSecret ? found : null);

/** The answers as they stand: what each question of the call has, attachments included. */
function answers(items: Question[]): QuestionAnswer[] {
  return items.map((item) => {
    const answer = answerDraft(sessionId, item.id);
    return { questionId: item.id, answer: composed(item), attachments: [...answer.attachments] };
  });
}

function clearDrafts(draftsToClear: InputDraft[], stepState: { step: number }): void {
  for (const draft of draftsToClear) draft.clear();
  stepState.step = 0;
}

// A draft the engine kept (the app was reloaded mid-batch) comes back with its question.
$effect(() => {
  const saved = current.draftAnswer?.trim() ?? '';
  if (draft.restored) return;
  draft.restored = true;
  if (saved && !draft.text && draft.picks.length === 0) draft.text = saved;
});

/** The secret is stored; the answer keeps a reference to it instead of the value. */
function stored(name: string) {
  const secret = leak;
  if (!secret) return;
  const mask = (value: string) => value.split(secret.value).join(`$${name}`);
  draft.text = mask(draft.text);
  draft.edits = Object.fromEntries(Object.entries(draft.edits).map(([index, value]) => [index, mask(value)]));
  notSecret = secret.value;
}

/** Ticks a choice. A single-answer question holds one: picking another replaces it, picking it again clears it. */
function pick(index: number): void {
  const has = draft.picks.includes(index);
  if (multiple) draft.picks = has ? draft.picks.filter((item) => item !== index) : [...draft.picks, index];
  else draft.picks = has ? [] : [index];
}

function startEdit(index: number): void {
  editing = index;
  editValue = choiceText(current.choices, draft.edits, index);
}

/** Keeps the reworded choice (and ticks it: rewording it means choosing it); an empty or unchanged box goes back to the agent's wording. */
function commitEdit(): void {
  const index = editing;
  if (index === null) return;
  editing = null;
  const value = editValue.trim();
  const next = { ...draft.edits };
  if (!value || value === current.choices[index]?.label) delete next[index];
  else {
    next[index] = value;
    if (!draft.picks.includes(index)) pick(index);
  }
  draft.edits = next;
}

// The inline box takes the keyboard as it opens, with its text selected so typing rewords it.
$effect(() => {
  if (editing === null || !editInput) return;
  editInput.focus();
  editInput.select();
});

// Another question (the next one of a batch) leaves any half-made rewording behind.
$effect(() => {
  void current.id;
  editing = null;
});
/** Whether anything sits above the question to scroll: a card with nothing there must not reserve room for it. */
const hasExplanation = $derived(!!(current.context || content.body || (single && current.askedOf)));

// A question that appears (or the next one of a batch) comes into view and takes the keyboard: the first option when it
// has some, else the answer box.
$effect(() => {
  void current.id;
  if (!card || settled) return;
  const root = card;
  const frame = requestAnimationFrame(() => {
    root.scrollIntoView({ block: 'nearest' });
    root.querySelector<HTMLElement>('.hl-ask-choice-main, [data-prompt-editor]')?.focus({ preventScroll: true });
  });
  return () => cancelAnimationFrame(frame);
});

async function addFiles(list: FileList | File[] | null): Promise<void> {
  if (!list || settled || busy) return;
  const current = draft;
  try {
    await current.addFiles(list, { sessionId });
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
  if (single && !hasAnswer) return;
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

/**
 * Enter on the question itself takes the primary forward action: Next while another question waits, Submit on the
 * last one. The note editor owns its Enter (the same two actions), a rewording input commits on Enter, and every
 * other control keeps its own key.
 */
function cardKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing) return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (single) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('input, textarea, [contenteditable="true"], .ws-menu, .ws-pop-wrap, .hl-pickers')) return;
  if (target?.closest('button, a') && !target.closest('.hl-ask-choice-main')) return;
  event.preventDefault();
  if (step < total - 1) void go(step + 1);
  else void submit();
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

<!-- The card's Enter shortcut is a wizard convenience; the controls inside keep their own keys. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="hl-ask" class:drag={dragOver} class:settled class:collapsed={collapsed && !settled} bind:this={card}
  role="group" aria-label={single ? 'Question from the agent' : `Questions from the agent (${step + 1} of ${total})`}
  onkeydown={cardKeydown}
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
  {#snippet tagText()}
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
  {/snippet}
  {#if settled}
    {#if single}
      <button type="button" class="hl-ask-tag hl-ask-disclosure" aria-expanded={showQuestion}
        onclick={() => (showQuestion = !showQuestion)}>
        {@render tagText()}
        <span class="hl-ask-disclosure-label">{showQuestion ? 'Hide question' : 'Show question'}<span class="hl-ask-fold-icon"><Icon name={showQuestion ? 'chevron-down' : 'chevron-right'} size={14} /></span></span>
      </button>
    {:else}
      <div class="hl-ask-tag">{@render tagText()}</div>
    {/if}
  {:else}
    <button type="button" class="hl-ask-tag hl-ask-fold" aria-expanded={!collapsed}
      title={collapsed ? 'Show the question' : 'Hide the question to read the chat'}
      onclick={() => (collapsed = !collapsed)}>
      {@render tagText()}
      {#if collapsed}
        <span class="hl-ask-fold-preview">{preview}</span>
        {#if hasAnswer}<span class="ws-faint">· draft kept</span>{/if}
      {/if}
      <span class="hl-ask-fold-icon"><Icon name={collapsed ? 'chevron-right' : 'chevron-down'} size={14} /></span>
    </button>
  {/if}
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
      {#if showQuestion}
        <div class="hl-ask-settled-question">
          {#if current.context}<div class="hl-ask-context"><RichMessage text={current.context} {sessionId} /></div>{/if}
          {#if content.body}<div class="hl-ask-context"><Markdown text={content.body} /></div>{/if}
          <div class="hl-ask-q"><Markdown text={content.ask} /></div>
          {#if current.choices.length > 0}
            <div class="hl-ask-choices" role="group" aria-label="Choices">
              {#each current.choices as item (item.label)}
                {@const on = pickedLabels.has(item.label)}
                <div class="hl-ask-choice" class:on>
                  <span class="hl-ask-choice-main hl-ask-choice-readonly">
                    <span class="hl-ask-choice-head">
                      <span class="hl-ask-choice-mark"><Icon name={on ? (current.multiple ? 'square-check' : 'circle-check') : (current.multiple ? 'square' : 'circle-dot')} size={14} /></span>
                      {item.label}
                    </span>
                    {#if item.description}<small>{item.description}</small>{/if}
                  </span>
                </div>
              {/each}
            </div>
          {/if}
        </div>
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
    <!-- Only the explanation scrolls: the question, its options and the buttons stay in view. Nothing to explain, nothing rendered. -->
    {#if hasExplanation}
      <div class="hl-ask-scroll">
        {#if single && current.askedOf}
          <div class="hl-ask-context">It asked <strong>{current.askedOf.title}</strong>, which can answer it; you can answer it here too.</div>
        {/if}
        {#if current.context}
          <!-- Keyed by question: details opened on one question of a batch start collapsed on the next. -->
          {#key current.id}<div class="hl-ask-context"><RichMessage text={current.context} {sessionId} /></div>{/key}
        {/if}
        {#if content.body}
          <div class="hl-ask-context"><Markdown text={content.body} /></div>
        {/if}
      </div>
    {/if}
    <div class="hl-ask-q"><Markdown text={content.ask} /></div>

    {#if current.choices.length > 0}
      <div class="hl-ask-choices" role={multiple ? 'group' : 'radiogroup'} aria-label={multiple ? 'Choices: tick any that apply' : 'Choices'}>
        {#each current.choices as item, index (item.label)}
          {@const on = draft.picks.includes(index)}
          {@const edited = !!draft.edits[index]?.trim()}
          <div class="hl-ask-choice" class:on class:editing={editing === index}>
            {#if editing === index}
              <span class="hl-ask-choice-main hl-ask-choice-editrow">
                <span class="hl-ask-choice-mark"><Icon name="pencil" size={14} /></span>
                <Input class="hl-ask-choice-edit" bind:el={editInput} bind:value={editValue} aria-label="Your wording of this choice" placeholder={item.label}
                  onkeydown={(event) => {
                    if (event.key === 'Enter') { event.preventDefault(); commitEdit(); }
                    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); editing = null; }
                  }}
                  onblur={commitEdit} />
              </span>
              <IconButton quiet icon="check" label="Use this wording (Enter); an empty box goes back to the original" onmousedown={(event: MouseEvent) => event.preventDefault()} onclick={commitEdit} />
            {:else}
              <button type="button" role={multiple ? 'checkbox' : 'radio'} disabled={busy !== null} aria-checked={on} class="hl-ask-choice-main"
                onclick={() => pick(index)}>
                <span class="hl-ask-choice-head">
                  <span class="hl-ask-choice-mark"><Icon name={multiple ? (on ? 'square-check' : 'square') : (on ? 'circle-check' : 'circle-dot')} size={14} /></span>
                  {choiceText(current.choices, draft.edits, index)}{index === recommendedIndex && !edited && !/recommended/i.test(item.label) ? ' · recommended' : ''}
                  {#if edited}<span class="hl-ask-edited">edited</span>{/if}
                </span>
                {#if item.description}<small>{item.description}</small>{/if}
              </button>
              <IconButton quiet icon="pencil" label={edited ? 'Edit your wording of this choice' : 'Reword this choice before sending it'} disabled={busy !== null} onclick={() => startEdit(index)} />
            {/if}
          </div>        {/each}
      </div>
    {/if}

    {#if draft.attachments.length > 0 || draft.uploading}
      <div class="hl-chips">
        <AttachmentChips files={draft.attachments} onRemove={(file) => (draft.attachments = draft.attachments.filter((item) => item.id !== file.id))} />
        {#if draft.uploading}<Chip><Spinner size={10} />uploading…</Chip>{/if}
      </div>
    {/if}
    {#if draft.uploadNote}<div class="hl-ask-note">{draft.uploadNote}</div>{/if}


    <div class="hl-ask-row">
      <div class="hl-ask-editor ws-setup-input" class:is-busy={busy !== null}>
        <PromptEditor bind:value={draft.text} scope={refScope} placeholder={inline ? (draft.picks.length ? 'Add a note…' : 'Type an answer…') : current.choices.length ? (draft.picks.length ? 'Add a note on top of your choice… / to reference' : 'Pick a choice, or type your own answer… / to reference') : 'Type an answer… / to reference files and attachments'} label="Answer"
          onsubmit={() => { if (single || step === total - 1) void submit(); else void go(step + 1); }} />
      </div>
      <input bind:this={fileInput} type="file" hidden multiple
        onchange={(event) => { void addFiles(event.currentTarget.files); event.currentTarget.value = ''; }} />
      <IconButton quiet action="attach" label="Attach images or documents" disabled={busy !== null || draft.uploading || draft.attachments.length >= MAX_ATTACHMENTS} onclick={() => fileInput?.click()} busy={draft.uploading} />
      <SecretsButton disabled={busy !== null} />
    </div>
    <!-- The settings get their own line, as in the composer: sharing the answer row squeezed the answer box to nothing. -->
    {#if !inline}
      <div class="hl-ask-settings"><Pickers answer /></div>
    {/if}
    {#if leak}
      {#key leak.value}
        <SecretWarning found={leak} onStore={stored} onIgnore={() => (notSecret = leak?.value ?? null)} />
      {/key}
    {/if}

    {#if single}
      <div class="hl-ask-actions">
        <Button variant="primary" class={busy === 'answer' ? 'is-busy' : ''} disabled={busy !== null || !hasAnswer || draft.uploading || !!leak} onclick={submit}>
          {#if busy === 'answer'}<Spinner size={11} />{:else}<Icon name="send" size={13} />{/if}
          {busy === 'answer' ? 'Sending…' : 'Send answer'}
        </Button>
        <Button class={` ${busy === 'decide' ? 'is-busy' : ''}`} disabled={busy !== null || draft.uploading} title="Let the agent decide this one and carry on" onclick={decide}>
          {#if busy === 'decide'}<Spinner size={11} />{:else}<Icon name="sparkles" size={13} />{/if}
          Let the agent decide
        </Button>
        <Button class={` ${busy === 'dismiss' ? 'is-busy' : ''}`} disabled={busy !== null || draft.uploading} title="Dismiss and stop this turn" onclick={dismiss}>
          {#if busy === 'dismiss'}<Spinner size={11} />{:else}<Icon name="x" size={12} />{/if}
          Dismiss and stop
        </Button>
      </div>
    {:else}
      <div class="hl-ask-actions">
        {#if step > 0}
          <Button disabled={busy !== null || draft.uploading} title="Back to the previous question, keeping this answer" onclick={() => void go(step - 1)}>
            <Icon name="arrow-left" size={12} /> Back
          </Button>
        {/if}
        {#if step < total - 1}
          <Button variant="primary" class={busy === 'answer' ? 'is-busy' : ''} disabled={busy !== null || draft.uploading || !!leak} title="Next question; this answer is kept and can still change" onclick={() => void go(step + 1)}>
            {#if busy === 'answer'}<Spinner size={11} />{:else}<Icon name="arrow-right" size={13} />{/if}
            Next
          </Button>
        {:else}
          <Button variant="primary" class={busy === 'answer' ? 'is-busy' : ''} disabled={busy !== null || draft.uploading || !!leak}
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
        <Button class={` ${busy === 'dismiss' ? 'is-busy' : ''}`} disabled={busy !== null || draft.uploading} title="Dismiss the questions and stop this turn" onclick={dismiss}>
          {#if busy === 'dismiss'}<Spinner size={11} />{:else}<Icon name="x" size={12} />{/if}
          Dismiss and stop
        </Button>
      </div>
      {#if answeredCount < total}
        <div class="hl-ask-hint">Questions left blank are reported to the agent as left blank.</div>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .hl-ask-choice-head { display: flex; align-items: center; gap: 5px; }
  .hl-ask-choice-mark { color: var(--faint); }
  .hl-ask-choice.on .hl-ask-choice-mark { color: var(--warn); }
  .hl-ask-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
  .hl-ask.drag { border-color: var(--primary); }
  .hl-ask-note { font: var(--type-hint) var(--sans); color: var(--warn); }
  .hl-ask-hint { font: var(--type-hint) var(--sans); color: var(--muted); }
  .hl-ask-results { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
  .hl-ask-results li { display: flex; flex-direction: column; gap: 2px; }
  .hl-ask-results-q { font-weight: 600; }
  .hl-ask-results-a { display: flex; align-items: center; gap: 4px; color: var(--muted, var(--faint)); }
</style>
