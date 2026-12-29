import path from 'node:path';
import type { SessionPlan, SkillUse, TimelineItem } from '@howlness/protocol';
import { authorOf, oneLine, transcriptText } from './coordination.js';
import { filesTouched } from './handoff.js';
import { describePlan, workingNotes } from './plan.js';

/** Why a backend's first prompt carries the chat it never saw. */
export type RecapReason = 'lost' | 'rewound' | 'switch' | 'imported' | 'side' | 'rollover';

const WHY: Record<RecapReason, string> = {
  lost: 'The app could not resume your earlier conversation with the user, so you start without it. ',
  rewound: 'The user rewound this conversation to an earlier prompt: everything after it is gone, and you start a fresh conversation from that point. ',
  switch: 'This session was moved here from another backend, so you start without the earlier conversation. ',
  imported: 'This session was copied here from another copy of the chat, so you start without the earlier conversation. ',
  side: 'This is a side chat: a throwaway aside the user opened next to their main session, copied from it at this point. The main session goes on without it and never sees this chat. ',
  rollover: 'The app started you on a fresh context to keep the cost down: the conversation below is the same one, and the user sees all of it. ',
};

/**
 * The `<previous_conversation>` block a backend gets with its first prompt when its own conversation does not cover
 * what the user sees: the CLI could not resume (or the user rewound to an earlier prompt, or the app moved the session
 * here from the other backend). It carries the end of the visible chat, so the model can read on with `read_session`.
 */
export function previousConversation(input: {
  /** The session id, so the model can read earlier items of the same thread. */
  id: string;
  items: TimelineItem[];
  reason: RecapReason;
  /** Whether the model has howlness's own tools, i.e. whether `read_session` can actually be used for the rest. */
  readsTranscript: boolean;
  /** For a side chat: the main session it was copied from, which the model can read for what happened there since. */
  of?: string | null;
  /** The session's plan, for a rollover: the goal and todos are what keeps the new context on course. */
  plan?: SessionPlan;
  /** For a rollover: the session's skill history and picked skills, and its folder, so what it had loaded can be named again. */
  skillUses?: SkillUse[];
  pickedSkills?: string[];
  cwd?: string;
}): string {
  if (input.reason === 'rollover') {
    return rolloverRecap({ id: input.id, items: input.items, plan: input.plan, readsTranscript: input.readsTranscript, skillUses: input.skillUses, pickedSkills: input.pickedSkills, cwd: input.cwd });
  }
  const recap = transcriptText(input.items, { limit: 40 });
  const more = input.readsTranscript ? ` (read_session with session_id ${input.id} and part=transcript reads earlier items)` : '';
  const main = input.reason === 'side' && input.of && input.readsTranscript
    ? `The main session is ${input.of}: read_session with that session_id shows what happened there after the copy. `
    : '';
  return `<previous_conversation>\n${WHY[input.reason]}${main}This is the end of that chat as the user sees it${more}:\n${recap}\n</previous_conversation>\n\n`;
}

/**
 * What a rollover recap may hold, in characters (4 to a token). A fresh context starts at about 50,000 tokens of
 * instructions and tools, so a recap of up to about 9,000 adds little to it, and forgetting a decision costs far more: the
 * agent asks again, or reads the same files twice. Each part has its own limit, so nothing pasted can re-bloat the context.
 */
export const ROLLOVER_TURNS = 8;
export const ROLLOVER_OPENING_MAX = 3000;
export const ROLLOVER_TURNS_MAX = 20_000;
/** The latest two turns are told almost in full; older ones shorter. */
const FULL_TURNS = 2;
const LATEST = { user: 6000, reply: 5000, aside: 600 };
const OLDER = { user: 1500, reply: 1500, aside: 200 };
const ROLLOVER_REQUESTS_MAX = 5000;
const ROLLOVER_DECISIONS_MAX = 5000;
const ROLLOVER_ACTIONS = 12;
const ROLLOVER_FILES_MAX = 30;
const ROLLOVER_DOCS_MAX = 15;
const ROLLOVER_SKILLS_MAX = 10;

const READ_TOOL = /^(read|view|cat|read_file|read_text_file|open_file)$/i;
const SKILL_FILE = /(^|\/)SKILL\.md$/i;
/** howlness's own housekeeping, which says nothing about the work. */
const BOOKKEEPING = /(^|[-_])(todo_write|todo_tick|set_goal|suggest_next_steps|report_intent|rename_session|set_session_emoji)$/;

const toolPath = (item: Extract<TimelineItem, { kind: 'tool' }>): string => {
  const args = (item.args ?? {}) as Record<string, unknown>;
  for (const key of ['path', 'file_path', 'filePath', 'file', 'target']) {
    const value = args[key];
    if (typeof value === 'string' && value.trim()) return value.trim().replace(/\\/g, '/');
  }
  return '';
};

/**
 * Skills the agent loaded earlier in the chat, which a fresh context no longer has: those in the skill history, plus
 * `skill` tool calls and `SKILL.md` reads in the thread (the Copilot CLI's skill use is not in the history). A skill
 * picked for the session is left out, because every prompt already carries its text.
 */
function skillsLoaded(items: TimelineItem[], uses: SkillUse[] | undefined, picked: string[] | undefined): string[] {
  const names = new Set<string>();
  for (const use of uses ?? []) names.add(use.name);
  for (const item of items) {
    if (item.kind !== 'tool' || item.ok === false) continue;
    if (/^skill$/i.test(item.name)) {
      const args = (item.args ?? {}) as Record<string, unknown>;
      const name = args.skill ?? args.name;
      if (typeof name === 'string' && name.trim()) names.add(name.trim());
    } else if (READ_TOOL.test(item.name)) {
      const file = toolPath(item);
      if (SKILL_FILE.test(file)) names.add(file.split('/').slice(-2, -1)[0] ?? '');
    }
  }
  for (const name of picked ?? []) names.delete(name);
  names.delete('');
  return [...names];
}

/** Docs the agent read earlier (markdown, `*.instructions.md`, anything under `docs/` or `openspec/`), paths only, latest last. */
function referenceDocsRead(items: TimelineItem[], cwd: string | undefined): string[] {
  const seen = new Set<string>();
  const root = cwd ? cwd.replace(/\\/g, '/').replace(/\/$/, '') : '';
  for (const item of items) {
    if (item.kind !== 'tool' || item.ok === false || !READ_TOOL.test(item.name)) continue;
    const file = toolPath(item);
    if (!file || SKILL_FILE.test(file) || /(^|\/)node_modules\//.test(file)) continue;
    if (!/\.mdx?$/i.test(file) && !/(^|\/)(docs|openspec)\//.test(file)) continue;
    const shown = root && file.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? path.posix.normalize(file.slice(root.length + 1)) : file;
    seen.delete(shown);
    seen.add(shown);
  }
  return [...seen];
}

const clip = (value: string, max: number): string => {
  const text = value.trim();
  return text.length > max ? `${text.slice(0, max - 1)}… (cut, ${text.length} characters)` : text;
};

const isInternal = (item: TimelineItem): boolean => item.kind === 'user' && item.from === 'internal';

/** The conversation as turns: each starts at a message that is not howlness's own, and holds everything up to the next. */
function conversationTurns(items: TimelineItem[]): TimelineItem[][] {
  const turns: TimelineItem[][] = [];
  let hiding = false;
  for (const item of items) {
    if (item.kind === 'user') {
      hiding = isInternal(item);
      if (!hiding) turns.push([item]);
    } else if (!hiding) turns[turns.length - 1]?.push(item);
  }
  return turns;
}

/** One turn in words, never tool calls. What the agent said along the way is cut first: its last message is the answer. */
function turnText(turn: TimelineItem[], max: typeof LATEST): string {
  const reply = turn.reduce((at, item, index) => (item.kind === 'assistant' && item.text.trim() ? index : at), -1);
  return turn.flatMap((item, index) => {
    switch (item.kind) {
      case 'user':
        return [`${authorOf(item)}: ${clip(item.text, max.user)}`];
      case 'assistant':
        return item.text.trim() ? [`assistant: ${clip(item.text, index === reply ? max.reply : max.aside)}`] : [];
      case 'question':
        return [`question to the user: ${oneLine(item.question.question, 400)}${item.question.answeredAt ? ` → answered: ${oneLine(item.question.answer ?? '', 800)}` : ' (not answered)'}`];
      case 'error':
        return [`error: ${clip(item.text, 500)}`];
      case 'cancelled':
        return [`cancelled message: ${clip(item.text, 400)}`];
      default:
        return [];
    }
  }).join('\n');
}

/** The latest lines that fit in `max` characters, in their order, and how many older ones were left out. */
function latestThatFit(lines: string[], max: number): { kept: string[]; left: number } {
  const kept: string[] = [];
  let size = 0;
  for (const line of [...lines].reverse()) {
    if (size + line.length > max) break;
    size += line.length + 1;
    kept.unshift(line);
  }
  return { kept, left: lines.length - kept.length };
}

const bullets = (title: string, lines: string[], max: number): string | null => {
  const { kept, left } = latestThatFit(lines, max);
  return kept.length ? `${title}${left ? ` (the latest ${kept.length} of ${lines.length})` : ''}:\n${kept.map((line) => `- ${line}`).join('\n')}` : null;
};

/** Files the agent wrote, those a patch names included. */
function filesWritten(items: TimelineItem[]): string[] {
  const files = new Set(filesTouched(items));
  for (const item of items) {
    if (item.kind !== 'tool' || item.ok === false || !/apply_patch/i.test(item.name)) continue;
    const patch = typeof item.args === 'string' ? item.args : Object.values((item.args ?? {}) as Record<string, unknown>).filter((value) => typeof value === 'string').join('\n');
    for (const match of patch.matchAll(/^\*\*\* (?:Add|Update) File: (.+)$/gm)) files.add(match[1]!.trim());
  }
  return [...files];
}

/**
 * The `<previous_conversation>` block of a rollover (Smart compact): the same chat on a fresh model context, told as
 * the conversation only. It anchors the new context with the goal, plan and working notes, what the user asked for since
 * the start (their opening request, their later ones, their answers to questions), and the files the agent wrote, then the
 * latest turns. Tool output and howlness's own reminders are left out; `read_session` reads them on demand.
 */
export function rolloverRecap(input: { id: string; items: TimelineItem[]; plan?: SessionPlan; readsTranscript: boolean; skillUses?: SkillUse[]; pickedSkills?: string[]; cwd?: string }): string {
  const turns = conversationTurns(input.items);
  const recent = turns.slice(-ROLLOVER_TURNS).map((turn, index, all) => turnText(turn, index >= all.length - FULL_TURNS ? LATEST : OLDER));
  let kept = recent;
  while (kept.length > 1 && kept.join('\n\n').length > ROLLOVER_TURNS_MAX) kept = kept.slice(1);
  const earlier = turns.slice(0, turns.length - kept.length);
  const sections: string[] = [];
  const plan = input.plan;
  if (plan && (plan.goal || plan.todos.length)) sections.push(`Current goal and plan:\n${describePlan(plan)}`);
  if (plan?.notes) sections.push(workingNotes(plan));
  const opening = earlier[0]?.[0];
  if (opening?.kind === 'user') sections.push(`The user's opening request, earlier than the turns below:\n${clip(opening.text, ROLLOVER_OPENING_MAX)}`);
  const requests = earlier.slice(1).flatMap(([item]) => (item?.kind === 'user' && (!item.from || item.from === 'resend') ? [oneLine(item.text, 400)] : []));
  const asked = bullets('What the user asked for after that, oldest first', requests, ROLLOVER_REQUESTS_MAX);
  if (asked) sections.push(asked);
  const answers = earlier.flat().flatMap((item) => (item.kind === 'question' && item.question.answeredAt
    ? [`${oneLine(item.question.question, 250)} → ${oneLine(item.question.answer ?? '', 500)}`] : []));
  const decided = bullets('Decisions the user already made when you asked (they stand; do not ask again)', answers, ROLLOVER_DECISIONS_MAX);
  if (decided) sections.push(decided);
  const files = filesWritten(input.items);
  if (files.length) {
    const shown = files.slice(-ROLLOVER_FILES_MAX);
    sections.push(`Files edited or created so far${files.length > shown.length ? ` (the latest ${shown.length} of ${files.length})` : ''}:\n${shown.map((file) => `- ${file}`).join('\n')}`);
  }
  const docs = referenceDocsRead(input.items, input.cwd);
  if (docs.length) {
    const shown = docs.slice(-ROLLOVER_DOCS_MAX);
    sections.push(`Reference docs read earlier (paths only; read again what you still need):\n${shown.map((file) => `- ${file}`).join('\n')}`);
  }
  const skills = skillsLoaded(input.items, input.skillUses, input.pickedSkills);
  if (skills.length) {
    sections.push(`Skills loaded earlier, whose instructions are not in this context: ${skills.slice(-ROLLOVER_SKILLS_MAX).join(', ')}. Load again any that still apply (the skill tool, or its SKILL.md) before editing.`);
  }
  const actions = (turns[turns.length - 1] ?? []).flatMap((item) => (item.kind === 'tool' && !BOOKKEEPING.test(item.name)
    ? [`${oneLine(item.title && item.title !== item.name ? `${item.name}: ${item.title}` : `${item.name} ${toolPath(item)}`.trim(), 160)}${item.ok === false ? ' (failed)' : ''}`] : []));
  if (actions.length) sections.push(`Your last tool calls in the latest turn, without their output:\n${actions.slice(-ROLLOVER_ACTIONS).map((line) => `- ${line}`).join('\n')}`);
  const body = kept.join('\n\n');
  const tail = body.length > ROLLOVER_TURNS_MAX ? `… ${body.slice(body.length - ROLLOVER_TURNS_MAX)}` : body;
  sections.push(`The latest ${kept.length === 1 ? 'turn' : `${kept.length} turns`}, oldest first (tool calls and their output are not included):\n${tail || 'None yet.'}`);
  const more = input.readsTranscript
    ? `\nFor anything older, read_session with session_id ${input.id} and part=transcript lists the whole thread with an index per item; part=item with that index returns one message or tool output in full. Look there before you ask the user something again or repeat long work.`
    : '';
  return `<previous_conversation>\n${WHY.rollover}Carry on from this; do not mention the fresh context unless it matters.\n\n${sections.join('\n\n')}${more}\n</previous_conversation>\n\n`;
}
