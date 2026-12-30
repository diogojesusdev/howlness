import type { FusionTier } from '@howlness/protocol';
import type { ContextOption, ContextTier, ModelInfo } from '@howlness/protocol';

/**
 * Wire shapes and pure mappers for the Copilot CLI ACP backend. Keeping the
 * mapping here (instead of inside the process/session code) makes the protocol
 * behaviour unit-testable without spawning the CLI.
 */

export interface CopilotUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface CopilotConfigOption {
  type?: string;
  id: string;
  name?: string;
  category?: string;
  description?: string;
  currentValue?: unknown;
  options?: Array<{ value: string; name?: string; description?: string; _meta?: Record<string, unknown> }>;
}

export interface CopilotToolCall {
  /** Present on tool_call/tool_call_update updates; permission requests also carry it. */
  toolCallId?: string;
  title?: string;
  name?: string;
  kind?: string;
  status?: string;
  rawInput?: unknown;
  rawOutput?: unknown;
  content?: unknown;
  locations?: unknown;
}

export interface CopilotPermissionOption {
  optionId: string;
  kind: string;
  name?: string;
}

export interface CopilotPermissionRequest {
  sessionId: string;
  toolCall: CopilotToolCall;
  options: CopilotPermissionOption[];
}

export interface CopilotElicitationRequest {
  sessionId: string;
  toolCallId?: string | null;
  mode?: string;
  message?: string;
  requestedSchema?: unknown;
  url?: string;
}

/** Normalized events the session host consumes; PI produces an analogous set. */
export type CopilotEvent =
  | { type: 'context.config'; contextTier: ContextTier | null; contextOptions: ContextOption[] }
  | { type: 'config.resolved'; model: string | null; effort: string | null }
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'assistant.end'; text: string; final: boolean; durationMs?: number }
  | { type: 'tool.start'; callId: string; name: string; title: string; args: unknown }
  | { type: 'tool.update'; callId: string; text: string }
  | { type: 'tool.end'; callId: string; ok: boolean; resultText: string; durationMs: number; images?: Array<{ data: string; mimeType: string }> }
  | { type: 'usage'; usage: CopilotUsage }
  | { type: 'context'; used: number; size: number }
  | { type: 'compaction' }
  /** The CLI's own plan (ACP `plan` update): its whole list of entries, each time it changes. */
  | { type: 'plan'; todos: Array<{ content: string; status: 'pending' | 'in_progress' | 'completed' }> }
  | { type: 'notice'; level: 'info' | 'warn' | 'error'; text: string };

/** ACP `plan` entries (`{ content, priority, status }`) as todo items; null when the update carries no list. */
export function planTodos(update: Record<string, unknown>): Array<{ content: string; status: 'pending' | 'in_progress' | 'completed' }> | null {
  if (!Array.isArray(update.entries)) return null;
  return update.entries
    .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
    .map((entry): { content: string; status: 'pending' | 'in_progress' | 'completed' } => ({
      content: typeof entry.content === 'string' ? entry.content.trim() : '',
      status: entry.status === 'in_progress' || entry.status === 'completed' ? entry.status : 'pending',
    }))
    .filter((entry) => entry.content);
}

export const FALLBACK_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];

/** The Copilot effort setting `--reasoning-effort` accepts, mapped from our levels. */
export function effortFromThinking(thinking: string | null | undefined): string | null {
  if (!thinking) return null;
  if (thinking === 'off') return 'none';
  return FALLBACK_EFFORTS.includes(thinking) ? thinking : null;
}

/** Our thinking level for a Copilot effort name (`none` is our `off`); null when we have no such level. */
export function thinkingFromEffort(effort: string | null | undefined): string | null {
  if (!effort) return null;
  if (effort === 'none') return 'off';
  return FALLBACK_EFFORTS.includes(effort) ? effort : null;
}

/** The model and effort the CLI reports as current (what `auto` resolved to, or what the user set). */
export function resolvedSelection(configOptions: CopilotConfigOption[], tier?: FusionTier): { model: string | null; effort: string | null } {
  const value = (id: string) => {
    const current = configOptions.find((option) => option.id === id)?.currentValue;
    return typeof current === 'string' && current ? current : null;
  };
  if (tier && value('model') === 'auto') return { model: 'fusion', effort: tier };
  return { model: value('model'), effort: value('reasoning_effort') };
}

/** ACP tool kinds → the engine's tool vocabulary (icons, titles, policy). */
export function mapToolName(kind: string | undefined): string {
  switch (kind) {
    case 'execute': return 'bash';
    case 'edit': return 'edit';
    case 'delete': return 'delete';
    case 'move': return 'move';
    case 'search': return 'grep';
    case 'read': return 'read';
    case 'fetch': return 'webfetch';
    case 'think': return 'think';
    case 'switch_mode': return 'mode';
    default: return 'tool';
  }
}

export function toolTitle(toolCall: { title?: string; kind?: string; name?: string }): string {
  const title = typeof toolCall.title === 'string' ? toolCall.title.trim() : '';
  if (title) return title.slice(0, 300);
  return mapToolName(toolCall.kind);
}

/** ACP kinds whose call is about a file: the CLI names it `fileName`, and everything here looks for `path`. */
const FILE_KINDS: ReadonlySet<string | undefined> = new Set(['read', 'edit', 'delete', 'move']);

export function toolArgs(toolCall: { rawInput?: unknown; kind?: string }): Record<string, unknown> {
  if (toolCall.rawInput && typeof toolCall.rawInput === 'object' && !Array.isArray(toolCall.rawInput)) {
    const args = toolCall.rawInput as Record<string, unknown>;
    if (!FILE_KINDS.has(toolCall.kind) || typeof args.path === 'string') return args;
    const file = [args.fileName, args.filePath, args.file_path].find((value) => typeof value === 'string' && value);
    return file ? { ...args, path: file } : args;
  }
  // `apply_patch` (how the OpenAI models edit) sends its patch as bare text: without it the edit would name no file.
  if (typeof toolCall.rawInput === 'string' && toolCall.rawInput.trim()) {
    return toolCall.rawInput.includes('*** Begin Patch') ? { patch: toolCall.rawInput } : { input: toolCall.rawInput };
  }
  return {};
}

/** Text a tool call produced: plain text, diffs and resource blocks become readable text. */
export function extractText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!content || typeof content !== 'object') return '';
  if (Array.isArray(content)) {
    return content
      .map((block) => extractText(block))
      .filter((part) => part.trim().length > 0)
      .join('\n');
  }
  const value = content as Record<string, unknown>;
  if (typeof value.type === 'string') {
    if (value.type === 'text' && typeof value.text === 'string') return value.text;
    if (value.type === 'content' || value.type === 'resource') return extractText(value.content ?? value.resource);
    if (value.type === 'diff') {
      const path = typeof value.path === 'string' ? value.path : 'file';
      const oldText = typeof value.oldText === 'string' ? value.oldText : '';
      const newText = typeof value.newText === 'string' ? value.newText : '';
      if (!oldText && !newText) return `changed ${path}`;
      const lines: string[] = [`--- ${path}`];
      if (oldText) lines.push(...oldText.split('\n').map((line) => `- ${line}`));
      if (newText) lines.push(...newText.split('\n').map((line) => `+ ${line}`));
      return lines.join('\n');
    }
    if (value.type === 'terminal' && typeof value.terminalId === 'string') return `terminal ${value.terminalId}`;
    return '';
  }
  if (typeof value.text === 'string') return value.text;
  if (typeof value.content === 'string') return value.content;
  return '';
}

export function usageFromPrompt(result: unknown): CopilotUsage | null {
  if (!result || typeof result !== 'object') return null;
  const usage = (result as { usage?: Record<string, unknown> }).usage;
  if (!usage || typeof usage !== 'object') return null;
  const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  const input = number(usage.inputTokens ?? usage.input);
  const output = number(usage.outputTokens ?? usage.output);
  const cacheRead = number(usage.cachedReadTokens ?? usage.cacheReadTokens ?? usage.cacheRead);
  const cacheWrite = number(usage.cachedWriteTokens ?? usage.cacheWriteTokens ?? usage.cacheWrite);
  if (!input && !output && !cacheRead && !cacheWrite) return null;
  return { input, output, cacheRead, cacheWrite };
}

/** A size the CLI prints on a context tier ("200K", "936K", "1.1M", or "Long · 1M"); null when there is none. It is rounded, not exact. */
export function parseContextSize(label: unknown): number | null {
  if (typeof label !== 'string') return null;
  const match = /(?:^|[\s·(])(\d+(?:\.\d+)?)\s*([km])\b/i.exec(label);
  if (!match) return null;
  const size = Math.round(Number(match[1]) * (match[2]!.toLowerCase() === 'm' ? 1_000_000 : 1_000));
  return size > 0 ? size : null;
}

/** The window of each context tier the current model offers, read from the names on the `contextTier` option. */
export function contextSizesFromConfig(configOptions: CopilotConfigOption[]): Partial<Record<ContextTier, number>> {
  const sizes: Partial<Record<ContextTier, number>> = {};
  for (const choice of configOptions.find((option) => option.id === 'contextTier')?.options ?? []) {
    if (choice.value !== 'default' && choice.value !== 'long_context') continue;
    const size = parseContextSize(choice.name);
    if (size) sizes[choice.value] = size;
  }
  return sizes;
}

/** The window a model has on `tier`: the long tier's when the session runs it, else the default tier's. */
export function windowOf(model: Pick<ModelInfo, 'contextWindow' | 'contextSizes'> | null | undefined, tier: ContextTier | null | undefined): number | null {
  if (!model) return null;
  return (tier === 'long_context' ? model.contextSizes?.long_context : undefined) ?? model.contextWindow;
}

export interface CopilotModelCatalog {
  currentModelId: string | null;
  models: ModelInfo[];
}

/**
 * The model list from `session/new`/`session/load`: `models.availableModels` plus
 * the billing `_meta` on the `model` config option's choices. Copilot models
 * report a credit multiplier and a price class, never a dollar price.
 */
export function mapModels(
  rawModels: unknown,
  configOptions: CopilotConfigOption[],
  efforts?: string[],
  tier?: FusionTier,
): CopilotModelCatalog {
  const levels = efforts ?? effortsFromConfig(configOptions);
  const byId = new Map<string, ModelInfo>();
  const add = (id: unknown, name: unknown, description: unknown, meta: unknown) => {
    if (typeof id !== 'string' || !id.trim()) return;
    const key = tier && id.trim() === 'auto' ? 'fusion' : id.trim();
    const metaObject = meta && typeof meta === 'object' ? meta as Record<string, unknown> : {};
    const existing = byId.get(key);
    const usage = typeof metaObject.copilotUsage === 'string' ? metaObject.copilotUsage : null;
    const priceCategory = typeof metaObject.copilotPriceCategory === 'string' ? metaObject.copilotPriceCategory : null;
    const info: ModelInfo = {
      provider: 'copilot',
      id: key,
      name: key === 'fusion' ? 'Copilot Fusion' : typeof name === 'string' && name.trim() ? name.trim() : key,
      contextWindow: existing?.contextWindow ?? null,
      maxTokens: null,
      reasoning: key === 'fusion' || (key !== 'auto' && levels.length > 0),
      thinkingLevels: key === 'fusion' ? ['standard', 'high', 'max'] : key === 'auto' ? ['off'] : [...levels],
      pricing: null,
      copilotUsage: usage ?? existing?.copilotUsage ?? null,
      copilotPriceCategory: priceCategory ?? existing?.copilotPriceCategory ?? null,
    };
    if (!existing || (!existing.copilotUsage && info.copilotUsage)) byId.set(key, info);
    void description;
  };

  const catalog = (rawModels && typeof rawModels === 'object' ? rawModels as Record<string, unknown> : {});
  const available = Array.isArray(catalog.availableModels) ? catalog.availableModels : [];
  for (const raw of available) {
    if (!raw || typeof raw !== 'object') continue;
    const value = raw as Record<string, unknown>;
    add(value.modelId ?? value.id, value.name, value.description, value._meta);
  }
  const modelOption = configOptions.find((option) => option.id === 'model');
  for (const choice of modelOption?.options ?? []) {
    add(choice.value, choice.name, choice.description, choice._meta);
  }
  const currentModelId = typeof catalog.currentModelId === 'string' && catalog.currentModelId
    ? catalog.currentModelId
    : (typeof modelOption?.currentValue === 'string' ? modelOption.currentValue : null);
  return { currentModelId: tier && currentModelId === 'auto' ? 'fusion' : currentModelId, models: [...byId.values()].filter((model) => model.id) };
}

/** Reasoning efforts the CLI advertises for the current model (empty when it has none). */
export function effortsFromConfig(configOptions: CopilotConfigOption[]): string[] {
  const option = configOptions.find((candidate) => candidate.id === 'reasoning_effort');
  const values = (option?.options ?? []).map((choice) => thinkingFromEffort(choice.value) ?? choice.value).filter(Boolean);
  return values.length ? values : [];
}

/** Does this CLI version surface `ask_user` as ACP elicitation? (>= 1.0.115) */
export function versionSupportsQuestions(version: string | null): boolean {
  return versionAtLeast(version, 1_000_115);
}

export function versionSupportsFusionTier(version: string | null): boolean {
  return versionAtLeast(version, 1_000_124);
}

function versionAtLeast(version: string | null, minimum: number): boolean {
  if (!version) return false;
  const match = version.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return false;
  const [, major, minor, patch] = match;
  const value = Number(major) * 1_000_000 + Number(minor) * 1_000 + Number(patch);
  return value >= minimum;
}

/** One field of an elicitation form, shown as its own question card. */
export interface ElicitationField {
  /** The schema property its answer goes into. */
  key: string;
  question: string;
  context?: string;
  /** Labels shown as choices; empty for a field the user types into. */
  choices: string[];
  /** choice label → the value sent back for it. */
  choiceValues: Map<string, unknown>;
  multiple: boolean;
  /** The choice the agent made the default (its recommendation); null when it gave none. */
  recommended: number | null;
  property: Record<string, unknown>;
}

export interface ElicitationMapping {
  /** The form's own message, asked alone when the form has no field. */
  question: string;
  /** One question per schema property, in schema order. */
  fields: ElicitationField[];
  /** Required properties that must be filled for the response to be valid. */
  requiredKeys: string[];
}

/** Turn an ACP elicitation (form mode) into the question cards the user answers one by one. */
export function mapElicitation(request: CopilotElicitationRequest): ElicitationMapping | null {
  if ((request.mode ?? 'form') !== 'form') return null;
  const schema = request.requestedSchema;
  if (!schema || typeof schema !== 'object') return null;
  const value = schema as Record<string, unknown>;
  const properties = (value.properties && typeof value.properties === 'object')
    ? value.properties as Record<string, Record<string, unknown>>
    : {};
  const required = Array.isArray(value.required) ? value.required.filter((key): key is string => typeof key === 'string') : [];
  const message = typeof request.message === 'string' ? request.message.trim() : '';
  const entries = Object.entries(properties).filter(([, property]) => !!property && typeof property === 'object');
  const fields = entries.map(([key, property], index): ElicitationField => {
    const title = textOf(property.title);
    const description = textOf(property.description);
    const heading = title || humanizeKey(key);
    // One field reads as the form's message; several each lead with their own title, the first also carrying the message.
    const question = entries.length === 1 ? (message || heading) : heading;
    const lead = entries.length === 1
      ? (title && title !== question ? title : '')
      : (index === 0 ? message : '');
    const context = [lead, description].filter(Boolean).join('\n\n');
    return { key, question, ...(context ? { context } : {}), ...fieldChoices(property), property };
  });
  return {
    question: message || 'The agent has a question.',
    fields,
    requiredKeys: required,
  };
}

/**
 * The answers the question cards produced (one per field, in order) → the elicitation content object.
 * Copilot's `ask_user` treats choices as suggestions and accepts a free-form
 * answer in any field, so an answer outside the choices is sent as typed.
 * A field left blank is left out, unless it is required: then it gets the agent's
 * default, or an empty value. Returns null only when the form has no field to carry
 * an answer (the agent is then told the user declined instead of receiving a made-up answer).
 */
export function elicitationContent(
  mapping: ElicitationMapping,
  answers: string[],
): Record<string, unknown> | null {
  if (!mapping.fields.length) return null;
  const content: Record<string, unknown> = {};
  mapping.fields.forEach((field, index) => {
    const answer = (answers[index] ?? '').trim();
    if (answer) content[field.key] = fieldValue(field, answer);
  });
  for (const key of mapping.requiredKeys) {
    if (key in content) continue;
    const field = mapping.fields.find((candidate) => candidate.key === key);
    if (!field) return null;
    content[key] = 'default' in field.property
      ? field.property.default
      : (field.property.type === 'array' ? [] : '');
  }
  return content;
}

function fieldValue(field: ElicitationField, answer: string): unknown {
  const lookup = (text: string): { value: unknown } | null => {
    const wanted = text.toLowerCase();
    for (const [label, value] of field.choiceValues) {
      if (label.toLowerCase() === wanted || String(value).toLowerCase() === wanted) return { value };
    }
    return null;
  };
  if (field.multiple) {
    const paragraphs = answer.split(/\r?\n\r?\n/);
    const first = paragraphs[0] ?? '';
    const lines = first.split(/\r?\n/);
    const hasChoiceList = lines.length > 1 && lines.every((line) => line.startsWith('- '));
    const selections = hasChoiceList ? lines.map((line) => line.slice(2).trim()).filter(Boolean) : [first];
    const notes = paragraphs.slice(1).join('\n\n').trim();
    // Copilot treats choice labels as suggestions; keep reworded or free-form selections and the note as typed.
    const values = selections.map((selection) => lookup(selection)?.value ?? selection);
    return notes ? [...values, notes] : values;
  }
  const matched = lookup(answer);
  if (matched) return field.property.type === 'array' ? [matched.value] : matched.value;
  if ((field.property.type === 'number' || field.property.type === 'integer') && /^-?\d+(\.\d+)?$/.test(answer)) {
    return Number(answer);
  }
  return field.property.type === 'array' ? [answer] : answer;
}

/** The choices a field offers and which one the agent recommended (its `default`). */
function fieldChoices(property: Record<string, unknown>): Pick<ElicitationField, 'choices' | 'choiceValues' | 'multiple' | 'recommended'> {
  const choiceValues = new Map<string, unknown>();
  const fallback = property.default;
  const enums = choiceEnums(property);
  if (enums.values.length) {
    for (const item of enums.values) {
      const label = item.label ?? item.value;
      if (!choiceValues.has(label)) choiceValues.set(label, item.value);
    }
  } else if (property.type === 'boolean') {
    choiceValues.set('Yes', true);
    choiceValues.set('No', false);
  } else if ((typeof fallback === 'string' && fallback.trim()) || typeof fallback === 'number') {
    // A typed field's default becomes the one choice, so the user can take it with a click.
    choiceValues.set(String(fallback), fallback);
  }
  const values = [...choiceValues.values()];
  const wanted = Array.isArray(fallback) ? (fallback.length === 1 ? fallback[0] : undefined) : fallback;
  const index = wanted === undefined ? -1 : values.findIndex((item) => item === wanted);
  return {
    choices: [...choiceValues.keys()],
    choiceValues,
    multiple: enums.multiple,
    recommended: index >= 0 ? index : null,
  };
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** `start_mode` / `startMode` → "Start mode", for a field the agent gave no title. */
function humanizeKey(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : key;
}
function choiceEnums(property: Record<string, unknown>): { values: Array<{ value: string; label?: string }>; multiple: boolean } {
  const items = property.type === 'array' && property.items && typeof property.items === 'object'
    ? property.items as Record<string, unknown>
    : null;
  const itemValues = items ? enumValues(items) : [];
  return itemValues.length
    ? { values: itemValues, multiple: true }
    : { values: enumValues(property), multiple: false };
}

function enumValues(property: Record<string, unknown>): Array<{ value: string; label?: string }> {
  const fromEnum = Array.isArray(property.enum)
    ? property.enum.filter((item): item is string => typeof item === 'string').map((item) => ({ value: item }))
    : [];
  if (fromEnum.length) return fromEnum;
  const variants = Array.isArray(property.oneOf)
    ? property.oneOf
    : (Array.isArray(property.anyOf) ? property.anyOf : []);
  const out: Array<{ value: string; label?: string }> = [];
  for (const variant of variants) {
    if (!variant || typeof variant !== 'object') continue;
    const item = variant as Record<string, unknown>;
    const firstEnum = Array.isArray(item.enum) && typeof item.enum[0] === 'string' ? item.enum[0] : null;
    const value = typeof item.const === 'string' ? item.const : firstEnum;
    if (!value) continue;
    out.push({ value, label: typeof item.title === 'string' ? item.title : undefined });
  }
  return out;
}

/** A short text for the approval card explaining what the tool will do. */
export function permissionPreview(toolCall: CopilotToolCall): string {
  const args = toolArgs(toolCall);
  for (const key of ['command', 'commands', 'path', 'fileName', 'filePath', 'diff', 'url', 'query', 'description']) {
    const value = args[key];
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 400);
    if (Array.isArray(value)) {
      const joined = value.filter((item): item is string => typeof item === 'string').join('\n').trim();
      if (joined) return joined.slice(0, 400);
    }
  }
  return toolTitle(toolCall);
}
