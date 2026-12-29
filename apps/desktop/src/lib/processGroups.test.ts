import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { withoutInternalTurns } from './internalTurns';
import { groupTimeline, repeatsReply, splitTurn } from './processGroups';

const ANSWER = 'Yes — as the record, ADRs are the right fit for howlness. But the record alone will not prevent bad prompts from undoing decisions; what prevents it is what howlness already works: a rule at the start of work to check the decisions, and the habit of writing one when a decision is made.';
const TYPO = ANSWER.replace('what prevents it is', 'what prevents it si');
const RESTATED = 'Yes — as a record, ADRs suit howlness well. But the record alone will not stop bad prompts from undoing decisions; what stops it is what howlness already does: a rule when work starts to check decisions, and the habit of writing one whenever a decision is made.';
const DIFFERENT = 'Yes — as the record, ADRs are useful, but they are not enough on their own. What prevents bad prompts from undoing decisions is the review before landing and the habit of checking the ADR index whenever a new decision is made.';

let counter = 0;
const id = () => `i${(counter += 1)}`;
const at = '2026-01-01T00:00:00Z';
const user = (text = 'go'): TimelineItem => ({ kind: 'user', id: id(), at, text });
const say = (text = 'hi'): TimelineItem => ({ kind: 'assistant', id: id(), at, text });
const think = (): TimelineItem => ({ kind: 'thinking', id: id(), at, text: '…' });
const tool = (): TimelineItem => ({ kind: 'tool', id: id(), at, callId: id(), name: 'bash', title: 'ls' });
const error = (): TimelineItem => ({ kind: 'error', id: id(), at, text: 'boom' });

const shape = (entries: ReturnType<typeof groupTimeline>) => entries.map((entry) => (entry.kind === 'item' ? entry.item.kind : `process:${entry.items.length}`));
const groups = (entries: ReturnType<typeof groupTimeline>) => entries.flatMap((entry) => (entry.kind === 'process' ? [entry] : []));

describe('a message that joined the running turn', () => {
  const joined = (): TimelineItem => ({ kind: 'user', id: id(), at, text: 'which port?', midTask: true });

  it('keeps the first reply after it open while the work goes on, and labels only the final answer', () => {
    const reply = say('Port 8787.');
    const items = [user(), tool(), joined(), reply, tool(), say('note'), tool(), say(ANSWER)];
    for (const running of [true, false]) {
      const rows = groupTimeline(items, running).flatMap((entry) => (entry.kind === 'item' && entry.item.kind === 'assistant' ? [entry] : []));
      expect(rows[0]).toMatchObject({ item: { text: 'Port 8787.' }, answer: { label: false } });
      if (!running) expect(rows[1]).toMatchObject({ item: { text: ANSWER }, answer: { label: true } });
    }
  });

  it('folds the same text after an ordinary prompt', () => {
    const items = [user(), say('Port 8787.'), tool(), say(ANSWER)];
    expect(groupTimeline(items).some((entry) => entry.kind === 'item' && entry.item.kind === 'assistant' && entry.item.text === 'Port 8787.')).toBe(false);
  });
});

describe('splitTurn', () => {
  it('keeps the reply written before a bookkeeping tool call in the answer', () => {
    const book = (name: string): TimelineItem => ({ kind: 'tool', id: id(), at, callId: id(), name, title: name });
    for (const name of ['suggest_next_steps', 'set_session_emoji', 'rename_session', 'mcp__howlness__suggest_next_steps', 'howlness-suggest_next_steps']) {
      const { process, answer } = splitTurn([user(), tool(), say('real answer'), book(name), say('Want me to go on?')]);
      expect(answer.filter((item) => item.kind === 'assistant').map((item) => (item as { text: string }).text)).toEqual(['real answer', 'Want me to go on?']);
      expect(process.map((item) => item.kind)).toEqual(['user', 'tool']);
    }
    expect(splitTurn([user(), say('note'), book('mcp__howlness__message_session'), say('done')]).answer).toHaveLength(1);
    expect(splitTurn([user(), say('note'), book('mcp__other__suggest_next_steps'), say('done')]).answer).toHaveLength(1);
  });

  it('keeps a full reply written before todo_write and next steps in the answer, with the short recap after them', () => {
    const book = (name: string): TimelineItem => ({ kind: 'tool', id: id(), at, callId: id(), name, title: name });
    const { process, answer } = splitTurn([
      user(), think(), say('the full reply'), book('howlness-suggest_next_steps'), book('howlness-todo_write'), say('short recap'),
    ]);
    expect(answer.filter((item) => item.kind === 'assistant').map((item) => (item as { text: string }).text)).toEqual(['the full reply', 'short recap']);
    expect(ids(process)).toEqual(['user', 'thinking']);
  });

  it('shows the reply as the answer while the turn runs once next steps were offered after the last real tool', () => {
    const book = (name: string): TimelineItem => ({ kind: 'tool', id: id(), at, callId: id(), name, title: name });
    const { answer } = splitTurn([user(), tool(), say('the reply'), book('howlness-suggest_next_steps')], true);
    expect(answer.map((item) => item.kind)).toEqual(['assistant', 'tool']);
    // A real tool after the next steps means the agent kept working.
    expect(splitTurn([user(), say('the reply'), book('howlness-suggest_next_steps'), tool(), say('more')], true).answer).toEqual([]);
    expect(splitTurn([user(), tool(), say('the reply'), book('howlness-todo_write')], true).answer).toEqual([]);
  });

  it('hides a reply repeated after a bookkeeping call and shows the later wording at the first reply\'s place', () => {
    const book: TimelineItem = { kind: 'tool', id: id(), at, callId: id(), name: 'suggest_next_steps', title: 'suggest_next_steps' };
    const first = say(TYPO);
    const again = say(ANSWER);
    const split = splitTurn([user(), tool(), first, book, think(), again]);
    expect([...split.repeated]).toEqual([again.id]);
    expect(split.latest.get(first.id)).toBe(ANSWER);
    const restated = say(RESTATED);
    const rewritten = splitTurn([user(), tool(), first, book, think(), restated]);
    expect([...rewritten.repeated]).toEqual([restated.id]);
    expect(rewritten.latest.get(first.id)).toBe(RESTATED);
    expect(splitTurn([user(), tool(), say(ANSWER), book, say('Want me to go on?')]).repeated.size).toBe(0);
    expect(splitTurn([user(), tool(), say(ANSWER), tool(), say(ANSWER)]).repeated.size).toBe(0);
  });

  const ids = (items: TimelineItem[]) => items.map((item) => item.kind);

  it('treats the only text of a turn without tools as the answer', () => {
    const { process, answer } = splitTurn([user(), say('hello')]);
    expect(ids(process)).toEqual(['user']);
    expect(ids(answer)).toEqual(['assistant']);
  });

  it('puts text after the last tool call in the answer and everything before it in the process', () => {
    const { process, answer } = splitTurn([user(), think(), tool(), say('final')]);
    expect(ids(process)).toEqual(['user', 'thinking', 'tool']);
    expect(ids(answer)).toEqual(['assistant']);
  });

  it('keeps narration between tools in the process', () => {
    const { process, answer } = splitTurn([user(), say('plan'), tool(), say('next'), tool(), say('done')]);
    expect(ids(process)).toEqual(['user', 'assistant', 'tool', 'assistant', 'tool']);
    expect(ids(answer)).toEqual(['assistant']);
  });

  it('has no answer when the turn stopped on a tool call', () => {
    const { process, answer } = splitTurn([user(), tool(), say('about to run'), tool()]);
    expect(process).toHaveLength(4);
    expect(answer).toEqual([]);
  });

  it('has no answer while the turn runs, even when text follows the latest tool', () => {
    const { process, answer } = splitTurn([user(), tool(), say('now checking')], true);
    expect(process).toHaveLength(3);
    expect(answer).toEqual([]);
  });
});

describe('liftedProse', () => {
  const summary = 'All three PRs are open and look good; the widget-planning-ui branch has 2 uncommitted files, SonarQube is re-running since code changed at 10:58, with task 10.3 still open and the K8s env not linked yet.';
  const list = '- PR 1 is open and approved\n- PR 2 is open, one approval missing\n- PR 3 is open, 2 files uncommitted';

  it('keeps a lead-in folded when the final answer stands on its own', () => {
    const lead = say('I am going to check git status across the repos.');
    expect(splitTurn([user(), tool(), lead, tool(), say(summary)]).lifted.size).toBe(0);
  });

  it('lifts the substantive message written before a tiny final that points back', () => {
    const lead = say('I am going to check git status across the repos. Then I can reply.');
    const result = say(summary);
    const final = say('Fixed the wording above: the link gap concerns the feature environment only.');
    const split = splitTurn([user(), tool(), lead, result, tool(), final]);
    expect([...split.lifted]).toEqual([result.id]);
    expect(split.process).toContain(result);
  });

  it('lifts it when the final is merely tiny, and a list counts as substantive when short', () => {
    const result = say(list);
    expect([...splitTurn([user(), tool(), result, tool(), say('Done.')]).lifted]).toEqual([result.id]);
  });

  it('lifts consecutive substantive messages, but not those before a tool call between them', () => {
    const first = say(summary);
    const second = say(list);
    const older = say(summary);
    const split = splitTurn([user(), older, tool(), first, second, tool(), say('ok')]);
    expect([...split.lifted].sort()).toEqual([first.id, second.id].sort());
  });

  it('lifts nothing for a single message, a turn without prose before the answer, or no answer', () => {
    expect(splitTurn([user(), say('Done.')]).lifted.size).toBe(0);
    expect(splitTurn([user(), tool(), tool(), say('Done.')]).lifted.size).toBe(0);
    expect(splitTurn([user(), say(summary), tool()]).lifted.size).toBe(0);
    expect(splitTurn([user(), tool(), say(summary)], true).lifted.size).toBe(0);
  });

  it('lifts the result even when the final is long but refers back', () => {
    const result = say(summary);
    const final = say(`${summary} As stated above, nothing else needs a decision from you right now.`);
    expect([...splitTurn([user(), result, tool(), final]).lifted]).toEqual([result.id]);
  });

  it('draws a lifted message as an answer row before the final answer, and keeps it in the compact view', () => {
    const result = say(summary);
    const final = say('Fixed the wording above.');
    const turn = [user(), tool(), say('Checking git status first.'), result, tool(), final];
    const rows = groupTimeline(turn);
    expect(rows.map((row) => (row.kind === 'item' ? `${row.item.kind}${row.answer ? ':answer' : ''}` : `process:${row.items.length}`)))
      .toEqual(['user', 'process:2', 'assistant:answer', 'process:1', 'assistant:answer']);
    const first = rows.find((row) => row.kind === 'item' && row.item === result);
    expect(first).toMatchObject({ answer: { label: true } });
  });
});

describe('repeatsReply', () => {
  it('treats the same text, a close rewrite, or a restated full answer as a repeat', () => {
    expect(repeatsReply(ANSWER, ANSWER)).toBe(true);
    expect(repeatsReply(TYPO, ANSWER)).toBe(true);
    expect(repeatsReply(ANSWER, RESTATED)).toBe(true);
    expect(repeatsReply('Done.', 'Done.')).toBe(true);
  });

  it('does not treat a short recap, a new answer, a different answer or a two-word change as a repeat', () => {
    expect(repeatsReply(ANSWER, 'Want me to set up the first few?')).toBe(false);
    expect(repeatsReply(ANSWER, 'Done!')).toBe(false);
    expect(repeatsReply('Done.', 'Done!')).toBe(false);
    expect(repeatsReply(ANSWER, DIFFERENT)).toBe(false);
    expect(repeatsReply(ANSWER, 'ADRs in howlness: a README index, a decision log, and a check that runs before each landing.')).toBe(false);
  });
});

describe('groupTimeline', () => {
  it('draws an answer the model wrote again after suggest_next_steps once, with its latest wording', () => {
    const book: TimelineItem = { kind: 'tool', id: id(), at, callId: id(), name: 'suggest_next_steps', title: 'suggest_next_steps' };
    const first = say(TYPO);
    const again = say(ANSWER);
    const entries = groupTimeline([user(), tool(), first, think(), book, again]);
    expect(shape(entries)).toEqual(['user', 'process:1', 'assistant', 'process:2']);
    const answers = entries.filter((entry) => entry.kind === 'item' && entry.item.kind === 'assistant');
    expect(answers.map((entry) => (entry.kind === 'item' && entry.item.kind === 'assistant' ? entry.item.text : ''))).toEqual([ANSWER]);
    expect(answers[0]).toMatchObject({ answer: { label: true }, item: { id: first.id } });
  });

  it('draws a reworded restatement of the answer once, with the latest wording', () => {
    const book: TimelineItem = { kind: 'tool', id: id(), at, callId: id(), name: 'suggest_next_steps', title: 'suggest_next_steps' };
    const first = say(ANSWER);
    const again = say(RESTATED);
    const entries = groupTimeline([user(), tool(), first, think(), book, again]);
    const answers = entries.filter((entry) => entry.kind === 'item' && entry.item.kind === 'assistant');
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ answer: { label: true }, item: { id: first.id, text: RESTATED } });
  });

  it('shows next steps after the answer, and not before the turn has ended', () => {
    const next = (): TimelineItem => ({ kind: 'next', id: id(), at, steps: [] });
    const book: TimelineItem = { kind: 'tool', id: id(), at, callId: id(), name: 'suggest_next_steps', title: 'next' };
    expect(shape(groupTimeline([user(), tool(), book, next(), tool(), say('answer'), user('again')])))
      .toEqual(['user', 'process:3', 'assistant', 'next', 'user']);
    expect(shape(groupTimeline([user(), tool(), next(), say('so far')], true))).toEqual(['user', 'process:2']);
  });

  it('holds next steps past a message that joined the turn, until its final response', () => {
    const next = (nextId: string): TimelineItem => ({ kind: 'next', id: nextId, at, steps: [] });
    const joined = (): TimelineItem => ({ ...user('also this'), midTask: true } as TimelineItem);
    const turn = [user(), tool(), say('first'), next('n1'), joined(), tool(), say('second')];
    expect(shape(groupTimeline(turn, true))).not.toContain('next');
    expect(shape(groupTimeline(turn)).slice(-2)).toEqual(['assistant', 'next']);
    // Offered again after the message: only the later ones are shown.
    const offered = groupTimeline([...turn, next('n2')]).flatMap((entry) => (entry.kind === 'item' && entry.item.kind === 'next' ? [entry.item.id] : []));
    expect(offered).toEqual(['n2']);
  });

  it('draws one next block after the answer when a hidden internal turn revised it, and still draws one only it offered', () => {
    const steps = (label: string) => [{ label, hint: label, prompt: label, action: { kind: 'send_prompt' as const, prompt: label } }];
    const revised: TimelineItem = { kind: 'next', id: 'n_revised', at, steps: steps('Revised') };
    const internal: TimelineItem = { kind: 'user', id: 'u_internal', at, text: '', from: 'internal' };
    const items: TimelineItem[] = [
      user(), say('answer'), { kind: 'next', id: 'n_first', at, steps: steps('First') },
      internal, say('ack'), revised,
    ];
    const entries = groupTimeline(withoutInternalTurns(items));
    expect(shape(entries)).toEqual(['user', 'assistant', 'next']);
    const shown = entries[2]!.kind === 'item' && entries[2]!.item.kind === 'next' ? entries[2]!.item : null;
    expect(shown).toMatchObject({ id: 'n_first', steps: steps('Revised') });

    const sole = groupTimeline(withoutInternalTurns([user(), say('answer'), internal, { kind: 'next', id: 'n_only', at, steps: steps('Only') }]));
    expect(shape(sole)).toEqual(['user', 'assistant', 'next']);
    expect(sole[2]!.kind === 'item' && sole[2]!.item.id).toBe('n_only');
  });

  it('draws no step group for a run of only bookkeeping calls unless asked to show them', () => {
    const book = (name = 'suggest_next_steps'): TimelineItem => ({ kind: 'tool', id: id(), at, callId: id(), name, title: name, ok: true });
    const turn = [user(), book(), say('answer'), book('mcp__howlness__todo_tick')];
    expect(shape(groupTimeline(turn, false, true))).toEqual(['user', 'assistant']);
    expect(shape(groupTimeline(turn))).toEqual(['user', 'process:1', 'assistant', 'process:1']);
    // Real work keeps its group, bookkeeping calls beside it included; a failed bookkeeping call is still shown.
    expect(shape(groupTimeline([user(), tool(), book(), say('answer')], false, true))).toEqual(['user', 'process:2', 'assistant']);
    const failed: TimelineItem = { kind: 'tool', id: id(), at, callId: id(), name: 'suggest_next_steps', title: 'suggest_next_steps', ok: false };
    expect(shape(groupTimeline([user(), failed, say('answer')], false, true))).toEqual(['user', 'process:1', 'assistant']);
  });

  it('folds the work before the final answer and labels the answer that follows work', () => {
    const entries = groupTimeline([user(), think(), tool(), say('plan'), tool(), say('final')]);
    expect(shape(entries)).toEqual(['user', 'process:4', 'assistant']);
    const group = entries[1];
    expect(group.kind === 'process' && group.items.filter((item) => item.kind === 'assistant')).toHaveLength(1);
    const answer = entries[2];
    expect(answer.kind === 'item' && answer.answer).toEqual({ label: true });
  });

  it('shows the text before a bookkeeping call but folds the thinking and the call around it', () => {
    const book: TimelineItem = { kind: 'tool', id: id(), at, callId: id(), name: 'mcp__howlness__suggest_next_steps', title: 'next' };
    const entries = groupTimeline([user(), tool(), say('| a | b |'), think(), book, think(), say('final')]);
    expect(shape(entries)).toEqual(['user', 'process:1', 'assistant', 'process:3', 'assistant']);
    expect(entries.map((entry) => (entry.kind === 'item' ? entry.answer ?? null : null))).toEqual([null, null, { label: true }, null, { label: false }]);
  });

  it('does not label the answer of a turn that ran no tools', () => {
    const entries = groupTimeline([user(), say('hi')]);
    expect(entries[1].kind === 'item' && entries[1].answer).toEqual({ label: false });
  });

  it('never folds a question, an error or the final answer, and does not reorder around them', () => {
    const entries = groupTimeline([user(), tool(), error(), tool(), think(), say()]);
    expect(shape(entries)).toEqual(['user', 'process:1', 'error', 'process:2', 'assistant']);
  });

  it('spins only on the newest group of a running turn: groups a row ended are done', () => {
    const entries = groupTimeline([user(), tool(), error(), tool()], true);
    const groups = entries.filter((entry) => entry.kind === 'process');
    expect(groups.map((entry) => entry.kind === 'process' && entry.active)).toEqual([false, true]);
    expect(groups.every((entry) => entry.kind === 'process' && entry.live)).toBe(true);
  });

  it('folds all work of a turn that has no answer yet or stopped on a tool', () => {
    expect(shape(groupTimeline([user(), think(), tool()]))).toEqual(['user', 'process:2']);
    expect(shape(groupTimeline([user(), say('x'), tool()]))).toEqual(['user', 'process:2']);
  });

  it('keeps the latest turn entirely in its live process group while it runs', () => {
    const entries = groupTimeline([user(), tool(), say('first'), user(), tool(), say('now')], true);
    expect(shape(entries)).toEqual(['user', 'process:1', 'assistant', 'user', 'process:2']);
    const [older, newest] = groups(entries);
    expect(older.live).toBe(false);
    expect(newest.live).toBe(true);
  });

  it('handles items before the first prompt and an empty timeline', () => {
    expect(shape(groupTimeline([tool(), say()]))).toEqual(['process:1', 'assistant']);
    expect(groupTimeline([])).toEqual([]);
  });
});

describe('what is noted about the user', () => {
  const call = (name: string, ok?: boolean) => ({ kind: 'tool', id: name, at: '', callId: name, name, title: name, ok }) as never;
  const items = [{ kind: 'user', id: 'u', at: '', text: 'shorter please' } as never, call('bash', true), call('user_memory_save', true), call('howlness-glossary_set', true)];
  const drawn = (quiet: boolean) => JSON.stringify(groupTimeline(items, false, quiet));

  it('draws no step for it in the thread, and keeps it in the full history', () => {
    expect(drawn(true)).not.toMatch(/user_memory_save|glossary_set/);
    expect(drawn(true)).toContain('bash');
    expect(drawn(false)).toContain('user_memory_save');
  });
});
