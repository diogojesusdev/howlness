import { imageBlocks } from '../tool-images.js';
import { failedResultText } from '../tool-failure.js';
import type { ContextOption, ContextTier, FusionTier } from '@howlness/protocol';
import type { AcpClient } from './acp.js';
import {
  effortFromThinking,
  effortsFromConfig,
  resolvedSelection,
  elicitationContent,
  extractText,
  mapElicitation,
  mapModels,
  mapToolName,
  permissionPreview,
  planTodos,
  toolArgs,
  toolTitle,
  usageFromPrompt,
  type CopilotConfigOption,
  type CopilotElicitationRequest,
  type CopilotEvent,
  type CopilotModelCatalog,
  type CopilotPermissionRequest,
  type CopilotUsage,
} from './types.js';

/**
 * One ACP conversation with the Copilot CLI. The CLI owns the transcript and
 * the model context; this class owns the wire session and turns its updates into
 * the small event set the session host understands.
 */
export interface CopilotSessionOptions {
  client: AcpClient;
  fusionTier?: FusionTier;
  cwd: string;
  /** Resume this CLI session; omit to create a new one. */
  sessionId?: string | null;
  /** Preferred model id (`claude-sonnet-5`); the CLI keeps its current one if unknown. */
  model?: string | null;
  /** Our thinking level (off/minimal/...) or a Copilot effort name. */
  effort?: string | null;
  contextTier?: ContextTier | null;
  mcpServers: Array<Record<string, unknown>>;
  onEvent: (event: CopilotEvent) => void;
  onPermission: (request: CopilotPermissionRequest) => Promise<'allow_once' | 'allow_always' | 'deny'>;
  onQuestion: (request: CopilotElicitationRequest) => Promise<
    | { action: 'accept'; content: Record<string, unknown> }
    | { action: 'decline' }
    | { action: 'cancel' }
  >;
}

export class CopilotSessionGoneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CopilotSessionGoneError';
  }
}

export interface CopilotPromptResult {
  stopReason: string;
  usage: CopilotUsage | null;
}

const MODEL_OPTION = 'model';
const EFFORT_OPTION = 'reasoning_effort';

export class CopilotSession {
  readonly id: string;
  readonly client: AcpClient;
  readonly fusionTier?: FusionTier;
  #hasHistory = false;

  get hasHistory(): boolean {
    return this.#hasHistory;
  }
  #options: CopilotSessionOptions;
  #configOptions: CopilotConfigOption[] = [];
  #catalog: CopilotModelCatalog = { currentModelId: null, models: [] };
  #resolvedModel: string | null = null;
  #resolvedEffort: string | null = null;
  #commands: Array<{ name: string; description?: string }> = [];
  #running = false;
  #idleWaiters: Array<() => void> = [];
  #segment = '';
  /** When the model response now streaming began: the prompt or the last tool call finishing. */
  #responseStartedAt: number | null = null;
  #toolStarts = new Map<string, number>();
  #closed = false;

  private constructor(id: string, options: CopilotSessionOptions) {
    this.id = id;
    this.client = options.client;
    this.fusionTier = options.fusionTier;
    this.#hasHistory = !!options.sessionId;
    this.#options = options;
  }

  static async open(options: CopilotSessionOptions): Promise<CopilotSession> {
    const { client, cwd, mcpServers } = options;
    if (options.sessionId) {
      let result: Record<string, unknown>;
      try {
        result = await client.request<Record<string, unknown>>('session/load', {
          sessionId: options.sessionId,
          cwd,
          mcpServers,
        }, 120_000);
      } catch (error) {
        throw new CopilotSessionGoneError(`could not resume the Copilot session: ${messageOf(error)}`);
      }
      const session = new CopilotSession(options.sessionId, options);
      session.#ingestResult(result);
      await session.#applyInitialPreferences();
      return session;
    }
    const result = await client.request<Record<string, unknown>>('session/new', { cwd, mcpServers }, 120_000);
    const id = typeof result?.sessionId === 'string' ? result.sessionId : '';
    if (!id) throw new Error('the Copilot CLI did not return a session id');
    const session = new CopilotSession(id, options);
    session.#ingestResult(result);
    await session.#applyInitialPreferences();
    return session;
  }

  /** Feed buffered updates that arrived before this object existed (session/new). */
  ingestBuffered(updates: Record<string, unknown>[]): void {
    for (const params of updates) this.ingest(params, true);
  }

  get running(): boolean {
    return this.#running;
  }

  get closed(): boolean {
    return this.#closed;
  }

  currentModelId(): string | null {
    return resolvedSelection(this.#configOptions, this.fusionTier).model ?? this.#catalog.currentModelId;
  }

  catalog(): CopilotModelCatalog {
    return this.#catalog;
  }

  commands(): Array<{ name: string; description?: string }> {
    return this.#commands;
  }

  configOptions(): CopilotConfigOption[] {
    return this.#configOptions;
  }

  contextSelection(): { contextTier: ContextTier | null; contextOptions: ContextOption[] } {
    const option = this.#configOptions.find((candidate) => candidate.id === 'contextTier');
    const contextOptions = (option?.options ?? [])
      .filter((item): item is typeof item & { value: ContextTier } => item.value === 'default' || item.value === 'long_context')
      .map((item) => ({ value: item.value, name: item.name ?? (item.value === 'default' ? 'Default' : 'Long') }));
    const value = option?.currentValue;
    return { contextTier: value === 'default' || value === 'long_context' ? value : null, contextOptions };
  }

  async setContextTier(tier: ContextTier): Promise<void> {
    const selection = this.contextSelection();
    if (!selection.contextOptions.some((option) => option.value === tier)) {
      throw new Error('This Copilot model or CLI version does not support that context size.');
    }
    if (selection.contextTier === tier) return;
    const result = await this.#setConfigCompacting('contextTier', tier);
    this.#ingestConfig(result);
    if (this.contextSelection().contextTier !== tier) throw new Error('Copilot did not apply the selected context size.');
  }

  /** Is the current model able to take a reasoning effort? `auto` never is: it picks the model, and the effort, itself. */
  supportsEffort(): boolean {
    return this.currentModelId() === 'fusion' || (this.currentModelId() !== 'auto' && this.#configOptions.some((option) => option.id === EFFORT_OPTION));
  }

  async setModel(model: string): Promise<void> {
    const result = await this.client.request<Record<string, unknown>>(
      'session/set_config_option',
      { sessionId: this.id, configId: MODEL_OPTION, value: this.fusionTier && model === 'fusion' ? 'auto' : model },
      30_000,
    );
    this.#ingestConfig(result);
  }

  async setEffort(effort: string): Promise<void> {
    const option = this.#configOptions.find((candidate) => candidate.id === EFFORT_OPTION);
    if (!option) throw new Error('the selected Copilot model does not accept a reasoning effort');
    const result = await this.#setConfigCompacting(EFFORT_OPTION, effort);
    this.#ingestConfig(result);
  }

  /** Sets a config option; when the CLI says the change needs a compaction first, compacts and tries once more. */
  async #setConfigCompacting(configId: string, value: string): Promise<Record<string, unknown>> {
    const set = () => this.client.request<Record<string, unknown>>(
      'session/set_config_option',
      { sessionId: this.id, configId, value },
      30_000,
    );
    try {
      return await set();
    } catch (error) {
      if (!/requires compaction/i.test(error instanceof Error ? error.message : String(error))) throw error;
    }
    await this.prompt('/compact');
    return set();
  }

  async prompt(text: string, images: Array<{ data: string; mimeType: string }> = []): Promise<CopilotPromptResult> {
    if (this.#running) {
      // A turn the user stopped can take a moment to unwind on the wire (the CLI answers
      // session/cancel asynchronously). The next prompt waits for it instead of failing.
      await this.whenIdle(30_000);
    }
    if (this.#running) throw new Error('the Copilot session is already running a turn');
    this.#running = true;
    this.#hasHistory = true;
    this.#segment = '';
    this.#responseStartedAt = Date.now();
    const prompt: Array<Record<string, unknown>> = [{ type: 'text', text }];
    for (const image of images) prompt.push({ type: 'image', data: image.data, mimeType: image.mimeType });
    try {
      const result = await this.client.request<Record<string, unknown>>(
        'session/prompt',
        { sessionId: this.id, prompt },
        0,
      );
      this.#flushSegment(true);
      const usage = usageFromPrompt(result);
      if (usage) this.#emit({ type: 'usage', usage });
      return {
        stopReason: typeof result?.stopReason === 'string' ? result.stopReason : 'end_turn',
        usage,
      };
    } catch (error) {
      this.#flushSegment();
      throw error;
    } finally {
      this.#running = false;
      for (const resolve of this.#idleWaiters.splice(0)) resolve();
    }
  }

  /** Ask the CLI to cancel the running turn. The prompt promise then resolves with `cancelled`. */
  cancel(): void {
    this.client.notify('session/cancel', { sessionId: this.id });
  }

  whenIdle(timeoutMs = 10_000): Promise<void> {
    if (!this.#running) return Promise.resolve();
    return new Promise((resolve) => {
      const waiter = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        const index = this.#idleWaiters.indexOf(waiter);
        if (index >= 0) this.#idleWaiters.splice(index, 1);
        resolve();
      }, timeoutMs);
      timer.unref?.();
      this.#idleWaiters.push(waiter);
    });
  }

  /** ACP notifications for this session. `replaying` skips transcript events from `session/load`. */
  ingest(params: Record<string, unknown>, replaying = false): void {
    const update = params.update;
    if (!update || typeof update !== 'object') return;
    const value = update as Record<string, unknown>;
    const kind = typeof value.sessionUpdate === 'string' ? value.sessionUpdate : '';
    switch (kind) {
      case 'available_commands_update': {
        const commands = Array.isArray(value.availableCommands) ? value.availableCommands : [];
        this.#commands = commands
          .filter((command): command is Record<string, unknown> => !!command && typeof command === 'object')
          .map((command) => ({
            name: typeof command.name === 'string' ? command.name : '',
            description: typeof command.description === 'string' ? command.description : undefined,
          }))
          .filter((command) => command.name);
        return;
      }
      case 'config_option_update': {
        this.#ingestConfig(value);
        return;
      }
      case 'session_info_update':
        return;
      case 'agent_message_chunk': {
        if (replaying) return;
        const text = extractText(value.content);
        if (!text) return;
        this.#segment += text;
        this.#emit({ type: 'text', text });
        return;
      }
      case 'agent_thought_chunk': {
        if (replaying) return;
        const text = extractText(value.content);
        if (text) this.#emit({ type: 'thinking', text });
        return;
      }
      case 'tool_call': {
        if (replaying) return;
        const toolCall = value as unknown as { toolCallId?: string; title?: string; kind?: string; rawInput?: unknown };
        const callId = typeof toolCall.toolCallId === 'string' ? toolCall.toolCallId : '';
        if (!callId) return;
        this.#flushSegment();
        this.#toolStarts.set(callId, Date.now());
        this.#emit({
          type: 'tool.start',
          callId,
          name: mapToolName(toolCall.kind),
          title: toolTitle(toolCall),
          args: toolArgs(toolCall),
        });
        return;
      }
      case 'tool_call_update': {
        if (replaying) return;
        const toolCall = value as unknown as { toolCallId?: string; status?: string; content?: unknown; rawOutput?: unknown; title?: string; kind?: string };
        const callId = typeof toolCall.toolCallId === 'string' ? toolCall.toolCallId : '';
        if (!callId) return;
        const status = typeof toolCall.status === 'string' ? toolCall.status : '';
        const started = this.#toolStarts.get(callId);
        if (!this.#toolStarts.has(callId)) {
          // Some tool kinds only report an update; draw the card now.
          this.#flushSegment();
          this.#toolStarts.set(callId, Date.now());
          this.#emit({
            type: 'tool.start',
            callId,
            name: mapToolName(toolCall.kind),
            title: toolTitle(toolCall),
            args: {},
          });
        }
        if (status === 'completed' || status === 'failed') {
          const text = extractText(toolCall.content) || extractText(toolCall.rawOutput);
          // The CLI may put the reason of a failed call in `error` rather than in the output.
          const resultText = status === 'failed' ? failedResultText(text, toolCall.rawOutput, value) : text;
          const images = imageBlocks(toolCall.content);
          if (!images.length) images.push(...imageBlocks(toolCall.rawOutput));
          this.#toolStarts.delete(callId);
          this.#emit({
            type: 'tool.end',
            callId,
            ok: status === 'completed',
            resultText,
            durationMs: Math.max(0, Date.now() - (started ?? Date.now())),
            ...(images.length ? { images } : {}),
          });
          // The next model response starts once every tool of this step has returned.
          if (this.#toolStarts.size === 0) this.#responseStartedAt = Date.now();
          return;
        }
        const text = extractText(toolCall.content);
        if (text) this.#emit({ type: 'tool.update', callId, text });
        return;
      }
      case 'usage_update': {
        if (replaying) return;
        const used = typeof value.used === 'number' ? value.used : 0;
        const size = typeof value.size === 'number' ? value.size : 0;
        if (size > 0) this.#emit({ type: 'context', used, size });
        return;
      }
      case 'plan':
      case 'plan_update': {
        if (replaying) return;
        const todos = planTodos(value);
        if (todos) this.#emit({ type: 'plan', todos });
        return;
      }
      case 'plan_removed':
      case 'current_mode_update':
      case 'compaction_summary_chunk':
        return;
      case 'compaction_update':
        // The summary replaces the first prompt, so the host must send its instructions again.
        if (!replaying) this.#emit({ type: 'compaction' });
        return;
      default:
        return;
    }
  }

  /** Server → client permission request; the host routes it here. */
  async handlePermission(request: CopilotPermissionRequest): Promise<unknown> {
    const answer = await this.#options.onPermission(request);
    const wanted = answer === 'deny'
      ? ['reject_once', 'reject_always']
      : answer === 'allow_always'
        ? ['allow_always', 'allow_once']
        : ['allow_once', 'allow_always'];
    let option = request.options.find((candidate) => wanted.includes(candidate.kind));
    if (!option) {
      option = answer === 'deny'
        ? request.options.find((candidate) => candidate.kind.startsWith('reject'))
        : request.options.find((candidate) => candidate.kind.startsWith('allow'));
    }
    if (!option) return { outcome: { outcome: 'cancelled' } };
    return { outcome: { outcome: 'selected', optionId: option.optionId } };
  }

  /** Server → client question (ACP elicitation). Older CLIs never send one. */
  async handleElicitation(request: CopilotElicitationRequest): Promise<unknown> {
    const mapping = mapElicitation(request);
    if (!mapping) return { action: 'decline' };
    const answer = await this.#options.onQuestion(request);
    if (answer.action !== 'accept') return { action: answer.action };
    return { action: 'accept', content: answer.content };
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    try {
      await this.client.request('session/close', { sessionId: this.id }, 10_000);
    } catch {
      // a session that is already gone needs no closing
    }
  }

  async #applyInitialPreferences(): Promise<void> {
    try {
      await this.#applyPreferences(this.#options.model ?? null, this.#options.effort ?? null);
    } catch (error) {
      await this.close();
      throw error;
    }
    // A remembered context size the CLI refuses (the model or CLI version does not offer it) must not keep the
    // session from starting: the session keeps the default and says so.
    // A model with no context choice already runs on the default size, so asking for "default" there is no failure.
    const tier = this.#options.contextTier;
    if (tier && !(tier === 'default' && this.contextSelection().contextOptions.length === 0)) {
      try {
        await this.setContextTier(tier);
      } catch (error) {
        this.#emit({ type: 'notice', level: 'warn', text: `Copilot kept its default context size: ${messageOf(error)}` });
      }
    }
  }

  async #applyPreferences(model: string | null, thinking: string | null): Promise<void> {
    // Always send the model, even when the CLI already reports it as current: the CLI only reports a default
    // there and can still resolve its own startup model (`auto`) at the first prompt unless a model is set.
    if (model) {
      try {
        await this.setModel(model);
      } catch (error) {
        this.#emit({
          type: 'notice',
          level: 'warn',
          text: `Copilot kept its default model: ${messageOf(error)}`,
        });
      }
    }
    const effort = effortFromThinking(thinking);
    // Fusion takes its tier from the process. Legacy Auto has no effort setting.
    if (!effort || this.currentModelId() === 'auto' || this.currentModelId() === 'fusion') return;
    const option = this.#configOptions.find((candidate) => candidate.id === EFFORT_OPTION);
    if (!option) {
      // Most models have no effort setting; the engine's default "medium" is not a
      // user choice there, so it must not produce a warning every session.
      if (effort !== 'medium') {
        this.#emit({ type: 'notice', level: 'warn', text: 'This Copilot model does not accept a reasoning effort.' });
      }
      return;
    }
    if (option.currentValue === effort) return;
    try {
      await this.setEffort(effort);
    } catch (error) {
      this.#emit({ type: 'notice', level: 'warn', text: `Copilot kept its reasoning effort: ${messageOf(error)}` });
    }
  }

  #ingestResult(result: Record<string, unknown>): void {
    this.#ingestConfig(result);
  }

  #ingestConfig(result: Record<string, unknown>): void {
    const options = Array.isArray(result.configOptions) ? result.configOptions : [];
    if (Array.isArray(result.configOptions)) this.#configOptions = options as CopilotConfigOption[];
    if (Array.isArray(result.configOptions)) this.#emit({ type: 'context.config', ...this.contextSelection() });
    if (Array.isArray(result.configOptions)) {
      // `auto` picks the model (and with it the effort) itself: tell the host what is really in use.
      const resolved = resolvedSelection(this.#configOptions, this.fusionTier);
      if (resolved.model !== this.#resolvedModel || resolved.effort !== this.#resolvedEffort) {
        this.#resolvedModel = resolved.model;
        this.#resolvedEffort = resolved.effort;
        this.#emit({ type: 'config.resolved', ...resolved });
      }
    }
    const models = result.models;
    if (models && typeof models === 'object') {
      this.#catalog = mapModels(models, this.#configOptions, effortsFromConfig(this.#configOptions), this.fusionTier);
    } else if (this.#catalog.models.length === 0) {
      this.#catalog = mapModels(null, this.#configOptions, effortsFromConfig(this.#configOptions), this.fusionTier);
    }
  }

  #flushSegment(final = false): void {
    const text = this.#segment;
    this.#segment = '';
    const started = this.#responseStartedAt;
    this.#responseStartedAt = null;
    if (text.trim()) {
      const durationMs = started !== null ? Math.max(0, Math.round(Date.now() - started)) : undefined;
      this.#emit({ type: 'assistant.end', text, final, ...(durationMs !== undefined ? { durationMs } : {}) });
    }
  }

  #emit(event: CopilotEvent): void {
    try {
      this.#options.onEvent(event);
    } catch {
      // a UI/timeline failure must not break the wire session
    }
  }
}

/** Human-readable tool preview used by the approval card in the host. */
export { permissionPreview };

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Re-exported so tests can assert the elicitation path without the session class. */
export { elicitationContent };
