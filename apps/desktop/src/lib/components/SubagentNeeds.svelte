<script lang="ts">
/**
 * What a sub-agent waits on, asked as cards (ADR-0068, ADR-0085): the approvals and the questions of its own thread, in
 * the log under its line and in the side panel under its conversation. Both places show the same cards and answer
 * the sub-agent's own session, so a decision made in one is the decision of the other.
 */
import type { Approval, ApprovalDecision, Question, QuestionAnswer, SessionSummary } from '@howlness/protocol';
import { chatStore } from '../store.svelte';
import Button from '../ui/Button.svelte';
import ApprovalCard from './ApprovalCard.svelte';
import AskCard from './AskCard.svelte';

const store = chatStore();
let { childId, approvals, questions, root = '', child = null, reload }: {
  childId: string;
  approvals: Approval[];
  questions: Question[];
  root?: string;
  /** Its session, for the way to its own page when its cards are not read yet. */
  child?: SessionSummary | null;
  /** Read its thread again after an answer. */
  reload: () => Promise<void>;
} = $props();

const post = (path: string, body: unknown) => store.api.post(`/api/sessions/${childId}/${path}`, body);
async function decide(approvalId: string, decision: ApprovalDecision): Promise<void> {
  try {
    await post('approval', { approvalId, decision });
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
    throw error;
  }
  await reload();
}
async function answer(answers: QuestionAnswer[], submit: boolean): Promise<void> {
  await post('questions/answers', { answers, submit });
  if (submit) await reload();
}
</script>

{#each approvals as approval (approval.id)}
  <ApprovalCard {approval} root={child?.cwd ?? root} onDecide={(decision) => decide(approval.id, decision)} onExplain={async (why) => { await post('message', { text: why, attachments: [], quotes: [] }); }} />
{/each}
{#if questions.length}
  {#key questions[0]!.id}
    <AskCard inline sessionId={childId} {questions} onSave={(answers) => answer(answers, false)} onSubmit={(answers) => answer(answers, true)}
      onDecide={() => answer(questions.map((question) => ({ questionId: question.id, answer: 'You decide: pick the most sensible option and continue.' })), true)}
      onDismiss={async () => { await post('abort', {}); }} />
  {/key}
{:else if !approvals.length && child}
  <Button size="sm" variant="primary" onclick={() => void store.openSessionFromCard(child.scopeId, child.id)}>Answer in its session</Button>
{/if}
