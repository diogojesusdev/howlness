import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

/** Requests the [flaky N] tag has failed so far, per conversation. */
const FLAKY_SEEN = new Map<string, number>();

/**
 * A deterministic OpenAI-compatible provider used when HOWLNESS_FAKE_MODEL=1.
 * It lets the whole app (sessions, tools, questions, approvals, timelines) run
 * and be tested without a real API key.
 */
export interface MockProvider {
  baseUrl: string;
  close: () => Promise<void>;
}

/**
 * Two models, because a single one makes "switch model mid-turn" impossible to reach in
 * fake mode — and that is a path the app has to be able to show.
 */
export const MOCK_MODEL_IDS = ['mock-coder', 'mock-alt'] as const;

interface ChatMessage {
  role: string;
  content?: unknown;
  tool_calls?: Array<{ function?: { name?: string } }>;
  tool_call_id?: string;
}

const RICH_REPLY = [
  'Here is a worked example with every rich block.\n\n',
  '```howl-tasks\n',
  'title: Release checklist\n',
  '---\n',
  '- [x] 1 Add the feature\n',
  '- [~] 2 Run the tests\n',
  '- [ ] 3 Update the changelog\n',
  '  Mention the new flags in the changelog entry.\n',
  '```\n\n',
  '```howl-diff\n',
  'title: Fix the handler\n',
  'file: src/handler.ts\n',
  '---\n',
  '@@ -1,3 +1,3 @@\n',
  '-return old\n',
  '+return next\n',
  '```\n\n',
  '```howl-code\n',
  'title: Handler\n',
  'lang: ts\n',
  'why: The early return keeps the happy path flat.\n',
  '---\n',
  "export function handle(input: string) {\n",
  "  if (!input) return 'empty';\n",
  "  return input.trim();\n",
  '}\n',
  '```\n\n',
  '```howl-details\n',
  'title: Why this matters\n',
  '---\n',
  'A small diff is quicker to review and cheaper to revert.\n',
  '```\n\n',
  '```howl-tabs\n',
  '=== Before\n',
  'The handler returned the raw input.\n',
  '=== After\n',
  'The handler trims the input and guards the empty case.\n',
  '```\n',
].join('');

const CHIPS_REPLY = [
  'Reference chips:\n\n',
  '- PR: [#21](https://github.com/acme/app/pull/21 "Fix the handler")\n',
  '- Jira: [PROJ-123](howlness:jira/PROJ-123 "Add the thing")\n',
  '- Task: [10.3](howlness:task/10.3)\n',
  '- Bare: acme/app#22, task 10.3 and PROJ-123 inside prose.\n',
].join('');

/** `[details]`: the HTML form of the technical details that models write instead of a `howl-details` fence. */
const HTML_DETAILS_REPLY = [
  'The fix is in and the checks pass.\n\n',
  '<details> <summary>Technical details</summary>\n\n',
  'Confirmed on local `main`; nothing was pushed.\n\n',
  '- Checks: **unit** and integration passed.\n',
  '- Not checked: Safari.\n\n',
  '```ts\nconst answer = 42;\n```\n\n',
  '</details>\n\n',
  'Tell me if you want it pushed.\n',
].join('');

const STATUS_REPLY = [
  'Here is where it stands.\n\n',
  '```howl-status\n',
  'change: demo-change\n',
  '```\n\n',
  'Two things need you: [#21](https://github.com/acme/app/pull/21 "Fix the handler") has failing CI and the web repo has unpushed work.\n',
].join('');

/**
 * `[think]`: reasoning the way a real reasoning model streams it — a thinking block ahead of the answer, which the
 * engine must keep out of the reply. Headed, so the chat's folded line has a gist to show.
 */
const THINK_REPLY = [
  '**Reading the request**\n\n',
  'The user asked what this repository does, so the first step is to see how it is laid out.\n\n',
  '**Planning the answer**\n\n',
  'The engine owns the session and the UI renders its timeline, so I will start from the entry points.\n',
].join('');

const SLOW_REPLY = 'This reply is intentionally long so a turn can be stopped mid-stream.\n\n'
  + Array.from({ length: 40 }, (_, index) => `Step ${index + 1}: the engine keeps streaming, and the UI keeps up.`).join('\n\n');

const MARKDOWN_REPLY = [
  '**Summary** — the engine is wired correctly and this reply came through the mock provider.\n\n',
  '1. The session was created from the UI.\n',
  '2. PI streamed this text as deltas.\n',
  '3. The cost line is computed from the usage record below.\n\n',
  '```ts\nconst answer = 42;\n```\n\n',
  '```mermaid\nflowchart LR\n  UI --> Engine\n  Engine --> PI\n  PI --> OpenRouter\n```\n',
  '\n> Ask a follow-up and this same thread continues.\n',
].join('');

export async function startMockProvider(): Promise<MockProvider> {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/v1/models' || url.pathname === '/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: MOCK_MODEL_IDS.map((id) => ({ id, object: 'model', owned_by: 'howlness' })) }));
      return;
    }
    if (url.pathname.endsWith('/chat/completions')) {
      // A multi-byte character can straddle two chunks; decoding with setEncoding keeps it whole.
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk: string) => (body += chunk));
      req.on('end', () => {
        let payload: { messages?: ChatMessage[]; model?: string; tools?: Array<{ function?: { name?: string } }> } = {};
        try {
          payload = JSON.parse(body || '{}');
        } catch {
          payload = {};
        }
        void streamReply(res, payload.messages ?? [], payload.model ?? MOCK_MODEL_IDS[0],
          payload.tools?.some((tool) => tool.function?.name === 'suggest_next_steps') === true);
      });
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}/v1`;

  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * A hand-off summary request (see handoff.ts): answered with the six sections and the session line it read, before any
 * other rule, because the material quotes the old transcript and its [ask], [tool]… would otherwise fire.
 */
function handoffReply(messages: ChatMessage[]): string | null {
  const system = messages.filter((message) => (message.role as string) === 'system' || (message.role as string) === 'developer')
    .map((message) => textOf(message.content)).join('\n');
  if (!system.includes('You write hand-off summaries')) return null;
  const material = textOf([...messages].reverse().find((message) => message.role === 'user')?.content) ?? '';
  const sessionLine = material.split('\n').find((line) => line.startsWith('Session ')) ?? 'an unknown session';
  return [
    '## Goal', `Carry on the work of ${sessionLine}`, '',
    '## What was done', 'The mock read the transcript.', '',
    '## Decisions', 'None.', '',
    '## Files touched', 'None.', '',
    '## Open questions', 'None.', '',
    '## Next steps', '- Check the folder and continue.',
  ].join('\n');
}

/** PI's request to summarize a conversation (a compaction): answered at once, before the old prompts it quotes can fire a rule. */
function compactionReply(messages: ChatMessage[]): string | null {
  const system = messages.filter((message) => (message.role as string) === 'system' || (message.role as string) === 'developer')
    .map((message) => textOf(message.content)).join('\n');
  return system.includes('context summarization assistant') ? '## Goal\nCarry on with the conversation the mock summarized.' : null;
}

/**
 * The `auto` mode's classifier (auto-approve.ts): judged on the proposed call alone, so a test picks the verdict in the
 * call it scripts — `[auto-block]` blocks it, `[auto-fail]` answers with no verdict, anything else is allowed.
 */
function autoApproveReply(messages: ChatMessage[]): string | null {
  const system = messages.filter((message) => (message.role as string) === 'system' || (message.role as string) === 'developer')
    .map((message) => textOf(message.content)).join('\n');
  if (!system.includes('auto-approval classifier')) return null;
  const material = textOf([...messages].reverse().find((message) => message.role === 'user')?.content) ?? '';
  const call = /<proposed_call>([\s\S]*?)<\/proposed_call>/.exec(material)?.[1] ?? '';
  if (call.includes('[auto-fail]')) return 'I am not sure.';
  if (call.includes('[auto-block]')) return JSON.stringify({ verdict: 'block', reason: 'the mock was told to block it' });
  return JSON.stringify({ verdict: 'allow', reason: 'the mock allows it' });
}

/**
 * The Sessions Tracker (session-tracker.ts): anchored sessions stay under their anchor, the rest join their workspace.
 * Keeps `dev:fake` and browser tests showing real goals without a provider.
 */
function sessionTrackerReply(messages: ChatMessage[]): string | null {
  const system = messages.filter((message) => (message.role as string) === 'system' || (message.role as string) === 'developer')
    .map((message) => textOf(message.content)).join('\n');
  if (!system.includes('Sessions Tracker for howlness')) return null;
  const material = textOf([...messages].reverse().find((message) => message.role === 'user')?.content) ?? '';
  const raw = /<tracker_input>([\s\S]*?)<\/tracker_input>/.exec(material)?.[1] ?? '';
  let input: {
    anchors?: Array<{ id: string; label: string; sessionIds: string[] }>;
    sessions?: Array<{ id: string; title: string; workspace?: string }>;
  } = {};
  try {
    input = JSON.parse(raw) as typeof input;
  } catch {
    return JSON.stringify({ goals: [] });
  }
  const sessions = Array.isArray(input.sessions) ? input.sessions : [];
  const known = new Set(sessions.map((session) => session.id));
  const goals: Array<{ label: string; sessionIds: string[] }> = [];
  const covered = new Set<string>();
  for (const anchor of Array.isArray(input.anchors) ? input.anchors : []) {
    const ids = anchor.sessionIds.filter((id) => known.has(id));
    if (!ids.length) continue;
    for (const id of ids) covered.add(id);
    goals.push({ label: anchor.label, sessionIds: ids });
  }
  const byWorkspace = new Map<string, typeof sessions>();
  for (const session of sessions) {
    if (covered.has(session.id)) continue;
    const workspace = session.workspace ?? '';
    byWorkspace.set(workspace, [...(byWorkspace.get(workspace) ?? []), session]);
  }
  for (const [workspace, list] of byWorkspace) {
    const label = list.length === 1 ? list[0]!.title : `Work in ${workspace || 'this workspace'}`;
    goals.push({ label, sessionIds: list.map((session) => session.id) });
  }
  return JSON.stringify({ goals });
}

async function streamReply(res: http.ServerResponse, messages: ChatMessage[], model: string, canSuggest: boolean): Promise<void> {
  const handoff = handoffReply(messages) ?? compactionReply(messages) ?? autoApproveReply(messages) ?? sessionTrackerReply(messages);
  if (handoff !== null) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const chunk = (delta: Record<string, unknown>, finish: string | null = null) => res.write(`data: ${JSON.stringify({
      id: 'chatcmpl-mock', object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`);
    chunk({ role: 'assistant', content: '' });
    for (const piece of chunkText(handoff, 64)) chunk({ content: piece });
    chunk({ content: '' }, 'stop');
    res.write(`data: ${JSON.stringify({
      id: 'chatcmpl-mock', object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model, choices: [],
      usage: { prompt_tokens: 900, completion_tokens: 120, total_tokens: 1020 },
    })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }
  // A report steered into an existing turn is context; keep following that turn's scripted calls.
  const scriptedMessages = messages.filter((message) => message.role !== 'user' || !textOf(message.content)?.startsWith('<session_report>'));
  const lastUserAt = scriptedMessages.map((message) => message.role).lastIndexOf('user');
  const last = scriptedMessages[lastUserAt];
  // A Workspace Master's prompt starts with the app's digest of the other sessions: their titles are not instructions.
  // The session mode's own paragraph leads the prompt and is not the user's message either, nor is the note the engine
  // puts before a request while the header still draws the previous request's plan.
  const text = (textOf(last?.content) ?? '')
    .replace(/<internal_plan_note>[\s\S]*?<\/internal_plan_note>\s*/g, '')
    .replace(/^<approvals>[\s\S]*?<\/approvals>\s*/, '')
    .replace(/<session_(?:state|context|sender)>[\s\S]*?<\/session_(?:state|context|sender)>/g, '')
    .replace(/^<mid_task_message [\s\S]*?<\/mid_task_message>\s*/, '')
    .replace(/^\s*Session mode: [A-Z]+\.[^\n]*\n\n/, '');
  const lastMessage = scriptedMessages.at(-1);
  const hasToolResult = lastMessage?.role === 'tool';
  const implicitCheck = (message?: ChatMessage) => message?.tool_call_id?.startsWith('mock_next_steps_') === true;
  const afterWork = hasToolResult && (!implicitCheck(lastMessage) || scriptedMessages.at(-3)?.role === 'tool');
  const toolResults = messages.filter((message) => message.role === 'tool' && !implicitCheck(message)).length;
  const wantsAsk = /\[ask\]|ask me/i.test(text);
  // [ask-batch]: three questions in one call, answered one by one in the wizard.
  const wantsAskBatch = /\[ask-batch\]/i.test(text) && !hasToolResult;
  // [ask-parent]: ask the session that started this one instead of the user.
  const wantsAskParent = /\[ask-parent\]/i.test(text) && !hasToolResult;
  // [ask-multi]: one question whose choices can be ticked together.
  const wantsAskMulti = /\[ask-multi\]/i.test(text) && !hasToolResult;
  // A launched session's question to the session that started it: the parent answers it, as a real one would.
  const askedById = /\(`([\w.-]+)`\) asks you to decide/.exec(text)?.[1] ?? '';
  const wantsTool = /\[tool\]|run something/i.test(text) && !hasToolResult;
  const wantsPlan = /\[plan\]/i.test(text);
  const wantsNotes = /\[notes\]/i.test(text) && !hasToolResult;
  // [cli]: run shell commands of the CLI tools, so the usage chip has CLI entries (some are refused in read-only mode).
  const wantsCli = /\[cli\]/i.test(text) && !hasToolResult;
  const wantsSub = /\[sub\]/i.test(text) && !hasToolResult;
  const wantsOrch = /\[orch\]/i.test(text) && !hasToolResult;
  // [skill]: open a project skill file, the path a real agent takes when it uses one.
  const wantsSkill = /\[skill\]/i.test(text) && !hasToolResult;
  // [emoji]: name the session with an emoji, as every session is asked to.
  const wantsEmoji = /\[emoji\]/i.test(text) && !hasToolResult;
  // [next]: offer next-step buttons, then answer.
  const wantsNext = /\[next\]/i.test(text) && !hasToolResult;
  // [next-group]: two steps that are alternatives of one decision, plus an ungrouped one.
  const wantsNextGroup = /\[next-group\]/i.test(text) && !hasToolResult;
  const wantsNextSpec = /\[next-spec\]/i.test(text) && !hasToolResult;
  // [links] <id> …: turn session ids into buttons that open them.
  const linkIds = /\[links\]((?:\s+[\w-]{8,})+)/i.exec(text)?.[1]?.trim().split(/\s+/) ?? [];
  // [image] <path>: read a picture, so the tool result carries an image.
  const imagePath = /\[image\]\s*(\S+)/i.exec(text)?.[1] ?? '';
  const uiUrl = /\[ui\]\s*(\S+)/i.exec(text)?.[1] ?? '';
  // [call <tool> <json args>] …: call the tools one after another (one per step), then answer (scripted tool calls in tests).
  const scriptedCalls = scriptedCallsIn(text);
  const turnMessages = scriptedMessages.slice(lastUserAt + 1);
  const callsDone = turnMessages.filter((message) => message.role === 'tool').length;
  const nextStepsCalled = turnMessages.some((message) => message.tool_calls?.some((call) => call.function?.name === 'suggest_next_steps'));
  const finalization = text.includes('<required_next_steps>');
  // `<required_answer>`: the engine is asking for the actual answer after the model went quiet (NO_REPLY).
  const requiredAnswer = text.includes('<required_answer>');
  const original = textOf(scriptedMessages.slice(0, lastUserAt).reverse().find((message) => message.role === 'user')?.content) ?? '';
  const scripted = scriptedCalls[callsDone] ?? null;
  // [system <text>]: say whether the system prompt contains <text>, quoting the lines that do (tests of prompt contributors).
  const systemProbe = /\[system\s+([^\]]+)\]/i.exec(text)?.[1]?.trim() ?? '';

  // [flaky N]: answer with a 503 for the first N requests of the conversation that carries the tag, then work normally
  // (the engine's own retry of transient errors; the tag stays in the first message, so a retry note does not lose it).
  const flakyTag = messages.filter((message) => message.role === 'user').map((message) => /\[flaky\s+(\d+)\]/i.exec(textOf(message.content) ?? '')).find(Boolean);
  if (flakyTag) {
    const key = `${flakyTag[0]}:${textOf(messages.find((message) => message.role === 'user')?.content) ?? ''}`;
    const seen = FLAKY_SEEN.get(key) ?? 0;
    if (seen < Number(flakyTag[1])) {
      FLAKY_SEEN.set(key, seen + 1);
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'Service Unavailable: the provider is overloaded', code: 503 }));
      return;
    }
  }

  // [fail]: answer with a provider error, the way OpenRouter answers a key it does not accept.
  if (/\[fail\]/i.test(text)) {
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ message: 'Missing Authentication header', code: 401 }));
    return;
  }
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });

  const send = (delta: Record<string, unknown>, finish: string | null = null) => {
    res.write(`data: ${JSON.stringify({
      id: 'chatcmpl-mock',
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`);
  };
  const sendUsage = (completion: number) => res.write(`data: ${JSON.stringify({
    id: 'chatcmpl-mock', object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model,
    choices: [], usage: { prompt_tokens: 420, completion_tokens: completion, total_tokens: 420 + completion },
  })}\n\n`);

  send({ role: 'assistant', content: '' });

  // [think]: stream reasoning first, as a reasoning model does. It is not part of the answer.
  if (/\[think\]/i.test(text) && !implicitCheck(lastMessage)) {
    for (const piece of chunkText(THINK_REPLY, 20)) {
      if (res.destroyed) return;
      send({ reasoning_content: piece });
      await sleep(10);
    }
  }

  if (scripted) {
    let args: Record<string, unknown> = {};
    try {
      args = scripted.args ? JSON.parse(scripted.args) as Record<string, unknown> : {};
    } catch {
      args = {};
    }
    // [pre <text>]: the note a model writes before a tool call, said ahead of each scripted call.
    const pre = /\[pre\s+([^\]]+)\]/i.exec(text)?.[1]?.trim();
    if (pre) send({ content: `${pre} (step ${callsDone + 1}). Then more detail follows here.\n\n` });
    sendToolCall(send, scripted.name, args);
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  // The UI-testing flow: open the URL in the prompt, then screenshot what is there.
  if (!hasToolResult && uiUrl) {
    sendToolCall(send, 'ui_open', { url: uiUrl });
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }
  if (hasToolResult && uiUrl && toolResults === 1) {
    sendToolCall(send, 'ui_screenshot', { label: 'the app', full_page: true });
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  // [plan]: set a goal, then write the todo list, then answer — the shape of a
  // session that keeps its plan visible while it works.
  if (wantsPlan && !implicitCheck(lastMessage)) {
    if (!hasToolResult) {
      const objective = `Ship it: ${text.replace(/\[plan\]\s*/i, '').trim().slice(0, 60)}`;
      sendToolCall(send, 'set_goal', { objective, done_when: 'the todo list is done and the tests pass' });
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    if (toolResults === 1) {
      sendToolCall(send, 'todo_write', {
        todos: [
          { content: 'Read the code that changes', status: 'completed' },
          { content: 'Make the change', status: 'in_progress' },
          { content: 'Verify and report', status: 'pending' },
        ],
      });
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
  }

  // [notes]: read the user's My Notes, then answer — the reading path sessions use.
  if (wantsNotes) {
    sendToolCall(send, 'read_my_notes', {});
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  if (wantsCli) {
    sendToolCall(send, 'bash', { command: 'kubectl get pods && gh pr view 1 && gh pr create --title x && git status' });
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  if (wantsSkill) {
    sendToolCall(send, 'read', { path: '.github/skills/from-project/SKILL.md' });
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  if (wantsEmoji) {
    sendToolCall(send, 'set_session_emoji', { emoji: '🛠️' });
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  if (wantsNextSpec) {
    sendToolCall(send, 'suggest_next_steps', {
      steps: [
        { label: 'Code review', action: { kind: 'openspec_code_review', change: 'demo' } },
        { label: 'Code quality', action: { kind: 'openspec_code_quality', change: 'demo' } },
        { label: 'SonarQube', action: { kind: 'openspec_sonarqube', change: 'demo' } },
        { label: 'Verify first', action: { kind: 'run_check', check: 'verify' } },
      ],
    });
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  if (wantsNextGroup) {
    sendToolCall(send, 'suggest_next_steps', {
      steps: [
        { label: 'Fix it here', hint: 'Patch the checkout that is open now.', group: 'approach', action: { kind: 'send_prompt', prompt: 'Fix it here' } },
        { label: 'Fix on a branch', hint: 'Start a session in its own worktree.', group: 'approach', action: { kind: 'start_session', prompt: 'Fix it on a branch', worktree: true } },
      ],
    });
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  if (wantsNext) {
    sendToolCall(send, 'suggest_next_steps', {
      steps: [
        { label: 'Run the tests', action: { kind: 'send_prompt', prompt: 'Run the tests and report the failures' } },
        { label: 'Run verify', action: { kind: 'run_check', check: 'verify' } },
        { label: 'Commit and push', action: { kind: 'commit_and_push' } },
      ],
    });
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  if (linkIds.length && !hasToolResult) {
    sendToolCall(send, 'link_sessions', { session_ids: linkIds, note: 'Related sessions' });
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  if (imagePath && !hasToolResult) {
    sendToolCall(send, 'read', { path: imagePath });
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  if (!hasToolResult && askedById) {
    sendToolCall(send, 'answer_question', { session_id: askedById, answer: 'Use the focused approach (the mock parent decided)' });
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  if (!hasToolResult && (wantsAsk || wantsAskBatch || wantsAskParent || wantsAskMulti || wantsTool || wantsSub || wantsOrch)) {
    const call = wantsSub
      ? {
        name: 'task',
        args: { task: 'Explore the folder and report what you find', name: 'Explorer', read_only: true },
      }
      : wantsOrch
        ? {
          name: 'start_session',
          args: { prompt: 'Child session work', title: 'Child from Workspace Master' },
        }
        : wantsAskParent
          ? {
            name: 'ask_user',
            args: {
              question: 'Which approach should I take for the change?',
              context: 'This is what the mock provider asks to exercise the question card.',
              choices: ['The focused change (recommended)', 'The broader refactor'],
              allow_freeform: true,
              ask: 'parent',
            },
          }
          : wantsAskMulti
            ? {
              name: 'ask_user',
              args: {
                question: 'Which parts should I include?',
                choices: ['Tests (recommended)', 'Docs', 'A changelog entry'],
                multiple: true,
              },
            }
          : wantsAskBatch
            ? {
              name: 'ask_user',
              args: {
                questions: [
                  {
                    question: 'Which approach should I take for the change?',
                    context: 'The mock provider asks three questions together to exercise the batch wizard.',
                    choices: ['The focused change (recommended)', 'The broader refactor'],
                  },
                  {
                    question: 'When should it ship?',
                    choices: ['As soon as it is green (recommended)', 'Wait for the next release'],
                  },
                  { question: 'What should the change be called?', allow_freeform: true },
                ],
              },
            }
          : wantsAsk
            ? {
              name: 'ask_user',
              args: {
                question: 'Which approach should I take for the change?',
                context: 'This is what the mock provider asks to exercise the question card.',
                choices: ['The focused change (recommended)', 'The broader refactor'],
                allow_freeform: true,
              },
            }
            : {
              name: 'bash',
              args: { command: 'echo hello from the mock provider' },
            };
    send({
      tool_calls: [{
        index: 0,
        id: `call_${Date.now()}`,
        type: 'function',
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      }],
    }, 'tool_calls');
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  // Ordinarily the fake model also makes a real finish check. Opt-outs exercise host recovery and bounded failure.
  // [quiet-answer] plays a model that ends a real turn on the quiet reply without ever answering.
  const skipCheck = finalization ? original.includes('[refuse-next-step-check]')
    : /\[(?:skip|refuse)-next-step-check\]|\[quiet-answer\]|<(?:internal_plan_reminder|hook_input)>/.test(text) || requiredAnswer;
  const quietAnswer = /\[quiet-answer\]/i.test(text) && !hasToolResult;
  if (canSuggest && !skipCheck && !nextStepsCalled) {
    const steps = finalization && original.includes('[skip-next-step-check]')
      ? [{ label: 'Verify the result', action: { kind: 'send_prompt', prompt: 'Verify the result' } }] : [];
    sendToolCall(send, 'suggest_next_steps', { steps }, `mock_next_steps_${Date.now()}`);
    sendUsage(12);
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }

  const wantsRich = /\[rich\]/i.test(text);
  const wantsSlow = /\[slow\]/i.test(text);
  const systemText = messages.filter((message) => (message.role as string) === 'system' || (message.role as string) === 'developer').map((message) => textOf(message.content)).join('\n');
  const systemLines = systemProbe ? systemText.split('\n').filter((line) => line.toLowerCase().includes(systemProbe.toLowerCase())).slice(0, 10) : [];

  // [echo]: answer with the whole prompt as the model received it (the reference table included).
  const wantsEcho = /\[echo\]/i.test(text) && !afterWork;
  const reply = finalization || text.includes('<internal_plan_reminder>')
    ? 'NO_REPLY'
    : requiredAnswer
    ? 'Here is the answer you asked for.'
    : quietAnswer
    ? 'NO_REPLY'
    : wantsEcho
    ? `PROMPT-START\n${text}\nPROMPT-END`
    : systemProbe && !afterWork
    ? (systemLines.length ? `System prompt has "${systemProbe}":\n${systemLines.join('\n')}` : `System prompt has no "${systemProbe}".`)
    : afterWork
    ? 'The tool call finished, so I can continue. Nothing else is needed here.\n\nThe mock provider is doing its job: tool calls, results and the follow-up turn all flow through the same session.'
    : wantsSlow
      ? SLOW_REPLY
      : wantsRich
        ? `You said: “${text.trim().slice(0, 120)}”.\n\n${RICH_REPLY}`
        : /\[chips\]/i.test(text)
          ? CHIPS_REPLY
          : /\[status\]/i.test(text)
            ? STATUS_REPLY
            : /\[details\]/i.test(text)
              ? HTML_DETAILS_REPLY
              : `You said: “${text.trim().slice(0, 200)}”.\n\n${MARKDOWN_REPLY}`;

  const chunkSize = wantsSlow ? 24 : 18;
  const delay = wantsSlow ? 90 : 18;
  for (const piece of chunkText(reply, chunkSize)) {
    if (res.destroyed) return;
    send({ content: piece });
    await sleep(delay);
  }
  send({ content: '' }, 'stop');
  sendUsage(260);
  res.write('data: [DONE]\n\n');
  res.end();
}

function sendToolCall(
  send: (delta: Record<string, unknown>, finish?: string | null) => void,
  name: string,
  args: Record<string, unknown>,
  id = `call_${Date.now()}`,
): void {
  send({
    tool_calls: [{
      index: 0,
      id,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    }],
  }, 'tool_calls');
}

/**
 * The `[call <tool> <json args>]` scripts in a prompt, in order. The arguments are read with their braces balanced and
 * strings respected, so a scripted call can carry nested objects (a todo list) and not just flat arguments.
 */
export function scriptedCallsIn(text: string): Array<{ name: string; args: string }> {
  const calls: Array<{ name: string; args: string }> = [];
  const head = /\[call\s+([a-z_][a-z0-9_]*)/gi;
  for (let found = head.exec(text); found; found = head.exec(text)) {
    let at = found.index + found[0].length;
    while (/\s/.test(text[at] ?? '')) at += 1;
    if (text[at] !== '{') {
      calls.push({ name: found[1]!, args: '' });
      continue;
    }
    let depth = 0;
    let quoted = false;
    let end = -1;
    for (let index = at; index < text.length; index += 1) {
      const char = text[index]!;
      if (quoted) {
        if (char === '\\') index += 1;
        else if (char === '"') quoted = false;
        continue;
      }
      if (char === '"') quoted = true;
      else if (char === '{') depth += 1;
      else if (char === '}' && (depth -= 1) === 0) {
        end = index;
        break;
      }
    }
    if (end === -1) {
      calls.push({ name: found[1]!, args: '' });
      continue;
    }
    calls.push({ name: found[1]!, args: text.slice(at, end + 1) });
    head.lastIndex = end + 1;
  }
  return calls;
}

function chunkText(text: string, size: number): string[] {  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
  return chunks;
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => (block && typeof block === 'object' && typeof (block as { text?: string }).text === 'string' ? (block as { text: string }).text : ''))
    .join('');
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
