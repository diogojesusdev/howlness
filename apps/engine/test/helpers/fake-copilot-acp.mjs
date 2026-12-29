#!/usr/bin/env node
/**
 * Deterministic stand-in for `copilot --acp --stdio`, used by the integration
 * suite through `HOWLNESS_COPILOT_ACP_ENTRY`. It speaks the ACP subset the
 * engine adapter implements: initialize, session/new, session/load, prompt,
 * cancel, set_config_option, close, permission requests and elicitation.
 *
 * Prompt keywords drive behaviour:
 *   [tool]  a gated shell tool (permission request)
 *   [ask]   a structured question (elicitation/create)
 *   [slow]  a turn that only finishes on session/cancel (or after 6s)
 *   [model] what model/effort the CLI currently has
 *   [shot]  a tool whose result carries an image
 *   [inspect-hook] return the prompt and MCP servers for a hook setup test
 * Anything else answers with a fixed sentence.
 */
import process from 'node:process';
import fs from 'node:fs';
import path from 'node:path';

const tier = process.argv.includes('--fusion-tier') ? process.argv[process.argv.indexOf('--fusion-tier') + 1] : null;
if (tier && (process.argv[process.argv.indexOf('--model') + 1] !== 'fusion' || !['standard', 'high', 'max'].includes(tier))) process.exit(1);
const history = (id) => tier && process.env.HOWLNESS_DATA_DIR && /^fake-session-\d+-\d+$/.test(id)
  ? path.join(process.env.HOWLNESS_DATA_DIR, id + '.json') : null;

const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let nextSession = 1;
let nextServerRequest = 100;
const sessions = new Map();
const pendingServerRequests = new Map();
let buffer = '';
let initializeInteractive = false;

const MODELS = {
  availableModels: [
    { modelId: 'fake-fast', name: 'Fake Fast', description: 'Cheap fake model', _meta: { copilotUsage: '0.33x', copilotPriceCategory: 'low', copilotEnablement: 'enabled' } },
    { modelId: 'fake-think', name: 'Fake Think', description: 'Reasoning fake model', _meta: { copilotUsage: '1x', copilotPriceCategory: 'medium', copilotEnablement: 'enabled' } },
  ],
  currentModelId: tier ? 'auto' : 'fake-fast',
};
if (tier) MODELS.availableModels.push({ modelId: 'auto', name: 'Auto' }, { modelId: 'auto', name: 'Auto' });

function configOptions(session) {
  return [
    {
      type: 'select',
      id: 'model',
      name: 'Model',
      currentValue: session.model,
      options: MODELS.availableModels.map((model) => ({
        value: model.modelId,
        name: model.name,
        description: model.description,
        _meta: model._meta,
      })),
    },
    ...(session.model === 'auto' ? [] : [{
      type: 'select',
      id: 'reasoning_effort',
      name: 'Reasoning Effort',
      currentValue: session.effort,
      options: [
        { value: 'none', name: 'none' },
        { value: 'low', name: 'low' },
        { value: 'medium', name: 'medium' },
        { value: 'high', name: 'high' },
      ],
    }]),
    {
      type: 'select',
      id: 'contextTier',
      name: 'Context Size',
      currentValue: session.contextTier,
      options: [{ value: 'default', name: '128K' }, { value: 'long_context', name: '1M' }],
    },
    {
      type: 'select',
      id: 'mode',
      name: 'Mode',
      currentValue: 'https://agentclientprotocol.com/protocol/session-modes#agent',
      options: [{ value: 'https://agentclientprotocol.com/protocol/session-modes#agent', name: 'Agent' }],
    },
    {
      type: 'select',
      id: 'allow_all',
      name: 'Allow All',
      currentValue: 'off',
      options: [{ value: 'off', name: 'Off' }, { value: 'on', name: 'On' }],
    },
  ];
}

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function respond(id, result) {
  write({ jsonrpc: '2.0', id, result });
}

function respondError(id, code, message) {
  write({ jsonrpc: '2.0', id, error: { code, message } });
}

function notify(sessionId, update) {
  write({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } });
}

function requestClient(method, params) {
  const id = nextServerRequest++;
  return new Promise((resolve) => {
    pendingServerRequests.set(id, resolve);
    write({ jsonrpc: '2.0', id, method, params });
  });
}

function sessionState(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) throw new Error(`unknown session ${sessionId}`);
  return session;
}

function commands() {
  return [
    { name: 'compact', description: 'Summarize conversation history.' },
    { name: 'usage', description: 'Display session usage metrics.' },
    { name: 'fake-skill', description: 'A fake skill from the fake CLI.', input: { hint: 'instructions' } },
  ];
}

async function streamText(sessionId, text) {
  for (const chunk of text.match(/.{1,12}/gs) ?? [text]) {
    notify(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: chunk } });
  }
}

async function nextStepCheck(session, promptId, steps) {
  const server = session.mcpServers.find(({ name, url }) => name === 'howlness' && url);
  if (!server) return;
  const callId = `call_fake_next_steps_${promptId}`;
  const rawInput = { steps };
  notify(session.id, { sessionUpdate: 'tool_call', toolCallId: callId, title: 'howlness-suggest_next_steps', kind: 'other', status: 'in_progress', rawInput });
  const response = await fetch(server.url, {
    method: 'POST',
    headers: { ...Object.fromEntries((server.headers ?? []).map(({ name, value }) => [name, value])), 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'suggest_next_steps', arguments: rawInput } }),
  });
  const payload = await response.json();
  const result = payload.result?.content?.[0]?.text ?? '';
  notify(session.id, { sessionUpdate: 'tool_call_update', toolCallId: callId,
    status: response.ok && payload.result && !payload.result.isError ? 'completed' : 'failed', rawOutput: { content: result } });
}

async function runPrompt(session, promptId, text) {
  const sessionId = session.id;
  session.current = promptId;
  session.cancelled = false;
  notify(sessionId, { sessionUpdate: 'usage_update', used: 1500, size: session.contextTier === 'long_context' ? 1_000_000 : 128_000 });
  notify(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Fake Copilot is thinking.' } });

  const finalization = text.includes('<required_next_steps>');
  if (!finalization) session.skipFinalization = /\[(skip|refuse)-next-step-check\]/.exec(text)?.[1];
  const answer = async (reply) => {
    if ((!finalization && !session.skipFinalization && !/<(?:internal_plan_reminder|hook_input)>/.test(text))
      || (finalization && session.skipFinalization !== 'refuse')) {
      const steps = finalization ? [{ label: 'Verify the result', action: { kind: 'send_prompt', prompt: 'Verify the result' } }] : [];
      await nextStepCheck(session, promptId, steps);
    }
    if (!session.cancelled && session.current === promptId) await streamText(sessionId, reply);
  };

  const finish = (stopReason, extra = {}) => {
    if (session.current !== promptId) return;
    session.current = null;
    respond(promptId, {
      stopReason,
      usage: { inputTokens: 200, outputTokens: 12, totalTokens: 212, cachedReadTokens: 150, cachedWriteTokens: 0 },
      ...extra,
    });
  };

  if (finalization) {
    await answer('NO_REPLY');
    finish('end_turn');
    return;
  }

  // The words the real CLI (1.0.130) answers with; a failure is text too, in a turn that ends normally.
  if (text === '/compact') {
    if (!session.prompted) await streamText(sessionId, 'Failed to run /compact: Error: Nothing to compact.');
    else {
      await new Promise((resolve) => setTimeout(resolve, 400));
      notify(sessionId, { sessionUpdate: 'usage_update', used: 700, size: 128_000 });
      await streamText(sessionId, 'Compacted conversation history and removed 2 messages and 800 tokens.');
    }
    session.prompted = false;
    finish('end_turn');
    return;
  }
  session.prompted = true;

  if (text.includes('[rewrite-output]')) {
    await answer(JSON.stringify({ decision: 'rewrite-reply', text: 'Checked and rewritten answer.' }));
    finish('end_turn');
    return;
  }

  if (text.includes('[output-check]')) {
    const redo = text.includes('Continue the task with this feedback');
    if (redo) await new Promise((resolve) => setTimeout(resolve, 1200));
    await answer(redo ? 'Checked final answer.' : 'Provisional answer.');
    finish('end_turn');
    return;
  }

  if (text.includes('[inspect-hook]')) {
    await answer(JSON.stringify({ decision: 'none', prompt: text, mcpServers: session.mcpServers }));
    finish('end_turn');
    return;
  }

  if (text.includes('[inspect-prompt]')) {
    await answer(`PROMPT-IMAGES=${session.lastImages ?? 0}\n${text}\nPROMPT-END`);
    finish('end_turn');
    return;
  }

  if (text.includes('[slow]')) {
    session.slowFinish = finish;
    setTimeout(() => {
      if (session.cancelled || session.current !== promptId) return;
      void answer('Slow turn finished.').then(() => finish('end_turn'));
    }, 6000).unref?.();
    return;
  }

  if (text.includes('[shot]')) {
    const callId = 'call_fake_shot';
    notify(sessionId, { sessionUpdate: 'tool_call', toolCallId: callId, title: 'Take a screenshot', kind: 'read', status: 'in_progress', rawInput: {} });
    notify(sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId: callId,
      status: 'completed',
      content: [
        { type: 'content', content: { type: 'text', text: 'captured the page' } },
        { type: 'content', content: { type: 'image', mimeType: 'image/png', data: PNG_1X1 } },
      ],
    });
    await answer('Here is the screenshot.');
    finish('end_turn');
    return;
  }

  if (text.includes('[hook-tool]')) {
    // A hook told to judge from its input that reaches for a tool anyway: the CLI ends the turn on the refusal.
    const callId = 'call_fake_hook_tool';
    const rawInput = { command: 'git status', description: 'fake tool' };
    notify(sessionId, { sessionUpdate: 'tool_call', toolCallId: callId, title: 'Run git status', kind: 'execute', status: 'pending', rawInput, locations: [] });
    await requestClient('session/request_permission', {
      sessionId,
      toolCall: { toolCallId: callId, title: 'Run git status', kind: 'execute', status: 'pending', rawInput },
      options: [
        { optionId: 'allow_once', kind: 'allow_once', name: 'Allow once' },
        { optionId: 'reject_once', kind: 'reject_once', name: 'Deny' },
      ],
    });
    notify(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'failed', rawOutput: { content: 'refused' } });
    await streamText(sessionId, 'Operation cancelled by user.');
    finish('end_turn');
    return;
  }

  if (text.includes('[tool]')) {
    const callId = 'call_fake_tool';
    const command = 'echo fake-tool-output';
    notify(sessionId, {
      sessionUpdate: 'tool_call',
      toolCallId: callId,
      title: 'Run a gated command',
      kind: 'execute',
      status: 'pending',
      rawInput: { command, description: 'fake tool' },
      locations: [],
    });
    const decision = await requestClient('session/request_permission', {
      sessionId,
      toolCall: {
        toolCallId: callId,
        title: 'Run a gated command',
        kind: 'execute',
        status: 'pending',
        rawInput: { command, description: 'fake tool' },
      },
      options: [
        { optionId: 'allow_once', kind: 'allow_once', name: 'Allow once' },
        { optionId: 'allow_always', kind: 'allow_always', name: 'Always allow' },
        { optionId: 'reject_once', kind: 'reject_once', name: 'Deny' },
      ],
    });
    const selected = decision?.outcome?.outcome === 'selected' ? decision.outcome.optionId : '';
    const allowed = selected === 'allow_once' || selected === 'allow_always';
    notify(sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId: callId,
      status: allowed ? 'completed' : 'failed',
      content: [{ type: 'content', content: { type: 'text', text: allowed ? 'fake tool output' : 'the user denied this command' } }],
      rawOutput: { content: allowed ? 'fake tool output' : 'the user denied this command' },
    });
    await answer(allowed ? 'Tool finished.' : 'Tool denied.');
    finish('end_turn');
    return;
  }

  // Starts a background command over the engine's MCP endpoint: `[bg <command>]` asks for permission first, as the CLI
  // does, and `[bg-trusted <command>]` calls it straight away, as for a tool the user trusts in the CLI.
  const background = /\[bg(-trusted)? ([^\]]+)\]/.exec(text);
  if (background) {
    const rawInput = { command: background[2], name: 'Unit tests' };
    const callId = `call_fake_bg_${promptId}`;
    const toolCall = { toolCallId: callId, title: 'howlness-start_command', kind: 'other', status: 'pending', rawInput };
    notify(sessionId, { sessionUpdate: 'tool_call', ...toolCall, locations: [] });
    let allowed = true;
    if (!background[1]) {
      const decision = await requestClient('session/request_permission', {
        sessionId,
        toolCall,
        options: [
          { optionId: 'allow_once', kind: 'allow_once', name: 'Allow once' },
          { optionId: 'allow_always', kind: 'allow_always', name: 'Always allow' },
          { optionId: 'reject_once', kind: 'reject_once', name: 'Deny' },
        ],
      });
      allowed = decision?.outcome?.optionId === 'allow_once';
    }
    let result = 'refused';
    if (allowed) {
      const server = session.mcpServers.find(({ name, url }) => name === 'howlness' && url);
      const response = await fetch(server.url, {
        method: 'POST',
        headers: { ...Object.fromEntries((server.headers ?? []).map(({ name, value }) => [name, value])), 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'start_command', arguments: rawInput } }),
      });
      result = (await response.json()).result?.content?.[0]?.text ?? '';
    }
    notify(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: allowed ? 'completed' : 'failed', rawOutput: { content: result } });
    await answer(`Background: ${result}`);
    finish('end_turn');
    return;
  }

  if (text.includes('[own]')) {
    // The CLI names the engine's MCP tools `howlness-<tool>` and guesses a kind from the verb: rename → move.
    const callId = 'call_fake_own';
    const rawInput = { title: 'Review of the change' };
    notify(sessionId, { sessionUpdate: 'tool_call', toolCallId: callId, title: 'howlness-rename_session', kind: 'move', status: 'pending', rawInput, locations: [] });
    const decision = await requestClient('session/request_permission', {
      sessionId,
      toolCall: { toolCallId: callId, title: 'howlness-rename_session', kind: 'move', status: 'pending', rawInput },
      options: [
        { optionId: 'allow_once', kind: 'allow_once', name: 'Allow once' },
        { optionId: 'reject_once', kind: 'reject_once', name: 'Deny' },
      ],
    });
    const allowed = decision?.outcome?.outcome === 'selected' && decision.outcome.optionId === 'allow_once';
    notify(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: allowed ? 'completed' : 'failed', rawOutput: { content: allowed ? 'renamed' : 'refused' } });
    await answer(allowed ? 'Own tool allowed.' : 'Own tool refused.');
    finish('end_turn');
    return;
  }

  if (text.includes('[ask]') || text.includes('[ask-multi]')) {
    const multi = text.includes('[ask-multi]');
    const elicited = await requestClient('elicitation/create', {
      sessionId,
      toolCallId: 'call_fake_question',
      mode: 'form',
      message: multi ? 'Which platforms should be included?' : 'Which colour should the fake Copilot use?',
      requestedSchema: {
        type: 'object',
        properties: multi
          ? {
            platforms: {
              type: 'array',
              title: 'Platforms',
              description: 'Where it should run.',
              items: {
                type: 'string',
                oneOf: [
                  { const: 'web', title: 'Web app' },
                  { const: 'desktop', title: 'Desktop app' },
                ],
              },
            },
            note: { type: 'string', title: 'Anything else?' },
          }
          : {
            colour: { type: 'string', title: 'Colour', enum: ['red', 'blue'], enumNames: ['Red', 'Blue'] },
          },
        required: [multi ? 'platforms' : 'colour'],
      },
    });
    const picked = elicited?.action === 'accept'
      ? (multi ? elicited.content?.platforms : elicited.content?.colour)
      : null;
    await answer(Array.isArray(picked)
      ? `Picked ${picked.join(', ')}${elicited.content?.note ? ` — ${elicited.content.note}` : ''}`
      : picked ? `Picked ${picked}` : 'No answer arrived.');
    finish('end_turn');
    return;
  }

  if (text.includes('[model]')) {
    await answer(`model=${session.model} effort=${session.effort} context=${session.contextTier}${tier ? ' tier=' + tier + ' id=' + session.id : ''}`);
    finish('end_turn');
    return;
  }

  if (text.includes('[caps]')) {
    await answer(`interactive=${initializeInteractive}`);
    finish('end_turn');
    return;
  }

  if (text.includes('[recap]')) {
    const recap = text.includes('<previous_conversation>');
    await answer(`session=${sessionId} recap=${recap} rewound=${text.includes('rewound this conversation')} kept=${text.includes('Kept prompt')} dropped=${text.includes('Dropped prompt')}`);
    finish('end_turn');
    return;
  }

  await answer('Hello from the fake Copilot backend.');
  finish('end_turn');
}

function handleRequest(message) {
  const method = message.method;
  const params = message.params ?? {};
  const id = message.id;

  if (method === 'initialize') {
    initializeInteractive = params.clientCapabilities?._meta?.['github.com/copilot']?.interactive === true;
    respond(id, {
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: true,
        mcpCapabilities: { http: true, sse: true },
        promptCapabilities: { image: true, audio: false, embeddedContext: true },
        sessionCapabilities: { close: {}, list: {} },
      },
      agentInfo: { name: 'Fake Copilot', title: 'Fake Copilot', version: '1.0.115-fake' },
      authMethods: [{ id: 'copilot-login', name: 'Log in with Copilot CLI', description: 'Fake CLI is always signed in.' }],
    });
    return true;
  }

  if (method === 'session/new') {
    const session = {
      id: `fake-session-${tier ? process.pid + '-' : ''}${nextSession++}`,
      model: MODELS.currentModelId,
      effort: 'medium',
      contextTier: 'default',
      current: null,
      cancelled: false,
      slowFinish: null,
      cwd: typeof params.cwd === 'string' ? params.cwd : '',
      mcpServers: Array.isArray(params.mcpServers) ? params.mcpServers : [],
    };
    sessions.set(session.id, session);
    notify(session.id, { sessionUpdate: 'available_commands_update', availableCommands: commands() });
    respond(id, { sessionId: session.id, models: MODELS, configOptions: configOptions(session) });
    return true;
  }

  if (method === 'session/load') {
    const sessionId = String(params.sessionId ?? '');
    const saved = history(sessionId);
    if (saved && fs.existsSync(saved)) sessions.set(sessionId, { ...JSON.parse(fs.readFileSync(saved, 'utf8')), mcpServers: params.mcpServers });
    if (!sessions.has(sessionId)) {
      respondError(id, -32002, 'Resource not found: session');
      return true;
    }
    const session = sessionState(sessionId);
    notify(session.id, { sessionUpdate: 'available_commands_update', availableCommands: commands() });
    respond(id, { sessionId: session.id, models: MODELS, configOptions: configOptions(session) });
    return true;
  }

  if (method === 'session/set_config_option') {
    const session = sessionState(String(params.sessionId ?? ''));
    const configId = String(params.configId ?? '');
    const value = String(params.value ?? '');
    if ((configId === 'model' && value === 'fusion') || (configId === 'reasoning_effort' && session.model === 'auto')) {
      respondError(id, -32602, 'Unsupported Fusion configuration');
      return true;
    }
    if (configId === 'model') session.model = value;
    else if (configId === 'reasoning_effort') session.effort = value;
    else if (configId === 'contextTier' && ['default', 'long_context'].includes(value)) session.contextTier = value;
    else {
      respondError(id, -32602, `Unknown config option '${configId}'`);
      return true;
    }
    const options = configOptions(session);
    notify(session.id, { sessionUpdate: 'config_option_update', configOptions: options });
    respond(id, { configOptions: options });
    return true;
  }

  if (method === 'session/prompt') {
    const session = sessionState(String(params.sessionId ?? ''));
    const saved = history(session.id);
    if (saved) fs.writeFileSync(saved, JSON.stringify({ ...session, mcpServers: [] }));
    if (session.current) {
      respond(session.current, { stopReason: 'cancelled', usage: { inputTokens: 1, outputTokens: 0 } });
      session.current = null;
    }
    const text = Array.isArray(params.prompt)
      ? params.prompt.map((block) => (block && block.type === 'text' ? String(block.text ?? '') : '')).join('\n')
      : '';
    const images = Array.isArray(params.prompt) ? params.prompt.filter((block) => block && block.type === 'image').length : 0;
    session.lastImages = images;
    void runPrompt(session, id, text).catch((error) => {
      respondError(id, -32603, error instanceof Error ? error.message : String(error));
    });
    return true;
  }

  if (method === 'session/close') {
    const sessionId = String(params.sessionId ?? '');
    sessions.delete(sessionId);
    respond(id, {});
    return true;
  }

  respondError(id, -32601, `Method not found: ${method}`);
  return true;
}

function handleNotification(message) {
  if (message.method === 'session/cancel') {
    const session = sessions.get(String(message.params?.sessionId ?? ''));
    if (!session) return;
    session.cancelled = true;
    const finish = session.slowFinish;
    session.slowFinish = null;
    if (finish) finish('cancelled');
    return;
  }
}

function handleMessage(message) {
  if (message.id !== undefined && message.id !== null && ('result' in message || 'error' in message)) {
    const pending = pendingServerRequests.get(message.id);
    if (!pending) return;
    pendingServerRequests.delete(message.id);
    if (message.error) pending({ action: 'decline' });
    else pending(message.result);
    return;
  }
  if (typeof message.method === 'string') {
    if (message.id === undefined || message.id === null) handleNotification(message);
    else handleRequest(message);
  }
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    handleMessage(message);
  }
});
process.stdin.on('end', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
