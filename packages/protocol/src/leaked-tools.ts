/**
 * Tool calls a model wrote into its reply as text instead of calling the tool.
 *
 * Some models (cheaper ones especially) now and then emit a call in their own tool-call markup, e.g.
 * `<suggest_next_steps><steps><button label="…" action="send_prompt" prompt="…" /></steps></suggest_next_steps>`, as
 * part of the answer. Nothing runs, and the markup ends up in the chat. The engine finds such blocks when a turn ends
 * (recovering what it can, or asking the model to call the tool), and the chat hides them from the answer.
 */

/** howlness's own tools: the names whose markup in a reply is a leaked call, never prose. */
export const HOWLNESS_TOOL_NAMES: readonly string[] = [
  'answer_question', 'archive_sessions', 'ask_user', 'ask_user_secret', 'configure_session', 'link_sessions', 'list_capabilities',
  'list_sessions', 'memory_delete', 'memory_list', 'memory_save', 'memory_update', 'message_change_master',
  'message_workspace_master', 'message_session', 'openspec_new_change', 'openspec_related_pr_add', 'openspec_related_pr_remove', 'openspec_repos', 'openspec_run_stage',
  'openspec_status', 'publish_artifact', 'read_my_notes', 'read_session', 'read_session_artifacts', 'record_correction',
  'record_decision', 'rename_session', 'request_capability', 'set_goal', 'set_session_emoji', 'start_session',
  'read_command', 'start_command', 'stop_command', 'stop_session', 'suggest_next_steps', 'todo_write', 'unwatch_session', 'wait_for_session', 'watch_session',
  'glossary_list', 'glossary_set', 'user_memory_list', 'user_memory_save', 'user_memory_update',
];

export interface LeakedToolCall {
  /** The tool the markup names. */
  name: string;
  /** Where the block starts and ends in the text (end exclusive). */
  start: number;
  end: number;
  /** What is between the opening and the closing tag ('' for a self-closing one). */
  body: string;
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The ranges of fenced code blocks: markup shown inside one is an example, not a leaked call. */
function fencedRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const fence = /^[ \t]*(```|~~~)/gm;
  let open: number | null = null;
  let marker = '';
  for (let match = fence.exec(text); match; match = fence.exec(text)) {
    if (open === null) {
      open = match.index;
      marker = match[1];
    } else if (match[1] === marker) {
      ranges.push([open, match.index + match[0].length]);
      open = null;
    }
  }
  if (open !== null) ranges.push([open, text.length]);
  return ranges;
}

/**
 * The leaked calls of `names` in `text`, in order. An opening tag is `<name` followed by a space, `>`, `/` or a stray
 * quote (models write `<suggest_next_steps">`); the block runs to its closing tag, or to the end of the text when the
 * model never closed it. Inline code and fenced blocks are left alone.
 */
export function findLeakedToolCalls(text: string, names: Iterable<string> = HOWLNESS_TOOL_NAMES): LeakedToolCall[] {
  const list = [...new Set(names)].filter(Boolean);
  if (!text || !list.length || !text.includes('<')) return [];
  const fences = fencedRanges(text);
  const inFence = (at: number) => fences.some(([from, to]) => at >= from && at < to);
  const open = new RegExp(`<(${list.map(escapeRegExp).join('|')})(?=[\\s>/"'])`, 'g');
  const calls: LeakedToolCall[] = [];
  for (let match = open.exec(text); match; match = open.exec(text)) {
    const start = match.index;
    if (inFence(start) || insideInlineCode(text, start)) continue;
    const name = match[1];
    const tagEnd = text.indexOf('>', start);
    if (tagEnd < 0) {
      calls.push({ name, start, end: text.length, body: '' });
      break;
    }
    if (text[tagEnd - 1] === '/') {
      calls.push({ name, start, end: tagEnd + 1, body: '' });
      open.lastIndex = tagEnd + 1;
      continue;
    }
    const closing = `</${name}>`;
    const close = text.indexOf(closing, tagEnd + 1);
    const end = close < 0 ? text.length : close + closing.length;
    calls.push({ name, start, end, body: text.slice(tagEnd + 1, close < 0 ? text.length : close) });
    open.lastIndex = end;
  }
  return calls;
}

/** Whether `at` sits between a pair of single backticks on its line. */
function insideInlineCode(text: string, at: number): boolean {
  const lineStart = text.lastIndexOf('\n', at - 1) + 1;
  const before = text.slice(lineStart, at);
  return (before.match(/`/g)?.length ?? 0) % 2 === 1;
}

/** The text without the leaked calls of `names`, trimmed at the end so no empty gap is left under the answer. */
export function stripLeakedToolCalls(text: string, names: Iterable<string> = HOWLNESS_TOOL_NAMES): string {
  const calls = findLeakedToolCalls(text, names);
  if (!calls.length) return text;
  let out = '';
  let at = 0;
  for (const call of calls) {
    out += text.slice(at, call.start);
    at = call.end;
  }
  out += text.slice(at);
  return out.replace(/\s+$/, '');
}

const ATTR = /([A-Za-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function attributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of tag.matchAll(ATTR)) attrs[match[1]] = decodeEntities(match[2] ?? match[3] ?? '');
  return attrs;
}

const decodeEntities = (value: string): string => value
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const STEP_FIELDS = new Set(['label', 'hint', 'group']);

/**
 * The steps of a leaked `suggest_next_steps` block, in the tool's own input shape, for the same checks a real call
 * goes through. Reads a JSON body (`{"steps": […]}` or a bare array) or one `<button …/>` / `<step …/>` element per
 * step, whose `action` attribute is the action's kind and whose other attributes (`prompt`, `url`, …) are its fields.
 */
export function leakedNextSteps(call: LeakedToolCall): unknown[] {
  const body = call.body.trim();
  if (body.startsWith('{') || body.startsWith('[')) {
    try {
      const parsed = JSON.parse(body) as unknown;
      if (Array.isArray(parsed)) return parsed;
      if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { steps?: unknown }).steps)) return (parsed as { steps: unknown[] }).steps;
    } catch {
      // Not JSON: read the elements below.
    }
  }
  const steps: unknown[] = [];
  for (const match of body.matchAll(/<(?:button|step)\b([^>]*?)\/?>/g)) {
    const attrs = attributes(match[1]);
    const step: Record<string, unknown> = {};
    const action: Record<string, string> = {};
    for (const [key, value] of Object.entries(attrs)) {
      if (STEP_FIELDS.has(key)) step[key] = value;
      else if (key === 'action' || key === 'kind') action.kind = value;
      else action[key] = value;
    }
    if (!action.kind && action.prompt) action.kind = 'send_prompt';
    if (action.kind) step.action = action;
    steps.push(step);
  }
  return steps;
}
