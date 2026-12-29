<script lang="ts">
/**
 * All changes: the question or permission a session of a change waits on, answered in the list with the chat's own card, so a short
 * answer does not cost leaving what is on screen. The draft is the session's: opening the session later shows the same
 * half-made answer.
 */
import type { Approval, ApprovalDecision, ChatPayload, Question, QuestionAnswer, SessionSummary } from '@howlness/protocol';
import { store } from '../store.svelte';
import { api } from '../api';
import ApprovalCard from '../components/ApprovalCard.svelte';
import AskCard from '../components/AskCard.svelte';
import Loading from '../ui/Loading.svelte';
import { openAsk } from './boardAnswer';

let { scopeId, session, onDone }: { scopeId: string; session: SessionSummary; onDone: () => void } = $props();

let asked = $state<Question[] | null>(null);
let approvals = $state<Approval[]>([]);
const base = $derived(`/api/sessions/${encodeURIComponent(session.id)}`);

$effect(() => {
  const id = session.id;
  void (async () => {
    try {
      const chat = await api.get<ChatPayload>(`/api/sessions/${encodeURIComponent(id)}/chat`);
      if (id !== session.id) return;
      approvals = chat.approvals.filter((approval) => !approval.decision);
      asked = approvals.length ? null : openAsk(chat.questions);
      // It waits on something this card cannot show (a secret, say): its own chat can.
      if (!asked && !approvals.length) {
        onDone();
        void store.openSession(scopeId, id);
      }
    } catch (error) {
      store.toast('error', error instanceof Error ? error.message : String(error));
      onDone();
    }
  })();
});

const send = (answers: QuestionAnswer[], submit: boolean) => api.post(`${base}/questions/answers`, { answers, submit });
async function submit(answers: QuestionAnswer[]): Promise<void> {
  await send(answers, true);
  onDone();
}
async function decide(approvalId: string, decision: ApprovalDecision): Promise<void> {
  try {
    await api.post(`${base}/approval`, { approvalId, decision });
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
    throw error;
  }
  approvals = approvals.filter((approval) => approval.id !== approvalId);
  if (!approvals.length) onDone();
}
</script>

<div class="cb-answer">
  {#if approvals.length}
    {#each approvals as approval (approval.id)}
      <ApprovalCard {approval} root={session.cwd ?? ''} onDecide={(decision) => decide(approval.id, decision)}
        onExplain={async (why) => { await api.post(`${base}/message`, { text: why, attachments: [], quotes: [] }); }} />
    {/each}
  {:else if asked}
    <AskCard inline sessionId={session.id} questions={asked}
      onSave={async (answers) => { await send(answers, false); }}
      onSubmit={submit}
      onDecide={() => submit(asked!.map((question) => ({ questionId: question.id, answer: 'You decide: pick the most sensible option and continue.' })))}
      onDismiss={async () => { await api.post(`${base}/abort`, {}); onDone(); }} />
  {:else}
    <Loading what="what it asks" />
  {/if}
</div>

<style>
  .cb-answer { flex: 1 0 100%; min-width: 0; padding: 2px 0 8px 22px; }
</style>
