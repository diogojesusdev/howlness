import path from 'node:path';
import type { SessionPlan, SkillUse, TimelineItem } from '@howlness/protocol';
import { authorOf, oneLine, transcriptText } from './coordination.js';
import { filesTouched } from './handoff.js';
import { describePlan } from './plan.js';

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

/** How many of the latest turns a rollover recap carries word for word. */
export const ROLLOVER_TURNS = 6;
/** The pinned opening request, one conversation line, and the whole recap's turn text; nothing pasted can re-bloat the new context. */
export const ROLLOVER_OPENING_MAX = 1200;
const ROLLOVER_USER_MAX = 1500;
const ROLLOVER_ASSISTANT_MAX = 2000;
export const ROLLOVER_TURNS_MAX = 14_000;
const ROLLOVER_FILES_MAX = 30;
const ROLLOVER_DOCS_MAX = 15;
const ROLLOVER_SKILLS_MAX = 10;

const READ_TOOL = /^(read|view|cat|read_file|read_text_file|open_file)$/i;
const SKILL_FILE = /(^|\/)SKILL\.md$/i;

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

/** The conversation as turns: each starts at a message that is not howlness's own, and holds only words, never tool calls. */
function conversationTurns(items: TimelineItem[]): string[][] {
  const turns: string[][] = [];
  let hiding = false;
  for (const item of items) {
    if (item.kind === 'user') {
      hiding = isInternal(item);
      if (hiding) continue;
      turns.push([`${authorOf(item)}: ${clip(item.text, ROLLOVER_USER_MAX)}`]);
      continue;
    }
    const turn = turns[turns.length - 1];
    if (hiding || !turn) continue;
    switch (item.kind) {
      case 'assistant':
        if (item.text.trim()) turn.push(`assistant: ${clip(item.text, ROLLOVER_ASSISTANT_MAX)}`);
        break;
      case 'question':
        turn.push(`question to the user: ${oneLine(item.question.question, 400)}${item.question.answeredAt ? ` → answered: ${oneLine(item.question.answer ?? '', 400)}` : ' (not answered)'}`);
        break;
      case 'error':
        turn.push(`error: ${clip(item.text, 500)}`);
        break;
      case 'cancelled':
        turn.push(`cancelled message: ${clip(item.text, 400)}`);
        break;
      default:
        break;
    }
  }
  return turns;
}

/**
 * The `<previous_conversation>` block of a rollover (Smart compact): the same chat on a fresh model context, told as
 * the conversation only. It anchors the new context with the goal and plan, the user's opening request (kept even when
 * it is older than the window), and the files the agent wrote, then the latest turns. Tool calls and outputs, and
 * howlness's own reminders, are left out; `read_session` reads them on demand.
 */
export function rolloverRecap(input: { id: string; items: TimelineItem[]; plan?: SessionPlan; readsTranscript: boolean; skillUses?: SkillUse[]; pickedSkills?: string[]; cwd?: string }): string {
  const turns = conversationTurns(input.items);
  const window = turns.slice(-ROLLOVER_TURNS);
  const sections: string[] = [];
  const plan = input.plan;
  if (plan && (plan.goal || plan.todos.length)) sections.push(`Current goal and plan:\n${describePlan(plan)}`);
  const firstUser = input.items.find((item): item is Extract<TimelineItem, { kind: 'user' }> => item.kind === 'user' && !isInternal(item));
  if (firstUser && turns.length > window.length) {
    sections.push(`The user's opening request, earlier than the turns below:\n${clip(firstUser.text, ROLLOVER_OPENING_MAX)}`);
  }
  const files = filesTouched(input.items);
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
  let kept = window.map((turn) => turn.join('\n'));
  while (kept.length > 1 && kept.join('\n\n').length > ROLLOVER_TURNS_MAX) kept = kept.slice(1);
  const body = kept.join('\n\n');
  const tail = body.length > ROLLOVER_TURNS_MAX ? `… ${body.slice(body.length - ROLLOVER_TURNS_MAX)}` : body;
  sections.push(`The latest ${kept.length === 1 ? 'turn' : `${kept.length} turns`}, oldest first (tool calls and their output are not included):\n${tail || 'None yet.'}`);
  const more = input.readsTranscript
    ? `\nFor anything older, or a tool's output, read_session with session_id ${input.id} and part=transcript reads the whole thread.`
    : '';
  return `<previous_conversation>\n${WHY.rollover}Carry on from this; do not mention the fresh context unless it matters.\n\n${sections.join('\n\n')}${more}\n</previous_conversation>\n\n`;
}
