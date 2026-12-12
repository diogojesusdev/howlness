import type { SessionPlan, TimelineItem } from '@howlness/protocol';
import { lastAssistantText, oneLine, transcriptText } from './coordination.js';
import { describePlan } from './plan.js';

/**
 * "Continue on another backend/model": a new session picks up where an old one stopped. Its first prompt is a
 * hand-off summary of the old session, written by a model from the old transcript, plan and artifacts; when no model
 * can write it, a summary is assembled from the same material without one.
 */

/** How much of the old transcript the summariser reads (items, newest last). */
export const HANDOFF_TRANSCRIPT_ITEMS = 120;

/** The sections every hand-off summary has, in this order. */
export const HANDOFF_SECTIONS = ['Goal', 'What was done', 'Decisions', 'Files touched', 'Open questions', 'Next steps'] as const;

export const HANDOFF_SYSTEM = [
  'You write hand-off summaries. A coding-agent session is being continued by a new agent on another model, which',
  'cannot see the old conversation. Read the material and write a summary the new agent can act on at once.',
  '',
  'Answer in Markdown with exactly these sections, as `## ` headings, in this order:',
  ...HANDOFF_SECTIONS.map((section) => `- ${section}`),
  '',
  'Rules: be concrete (file paths, commands, names, numbers); say what is finished and what is not; keep decisions',
  'with their reason; under "Files touched" list paths, one per line; write "None." for an empty section; do not',
  'invent anything the material does not show; no preamble and no closing remarks. At most about 600 words.',
].join('\n');

export interface HandoffSource {
  id: string;
  title: string;
  backend: string;
  model: string | null;
  cwd: string | null;
  branch?: string | null;
  items: TimelineItem[];
  plan: SessionPlan;
  /** One line per artifact, as read_session lists them; empty when there are none. */
  artifacts: string;
}

/** Paths the old session's tools wrote or edited, from their arguments, oldest first, without repeats. */
export function filesTouched(items: TimelineItem[]): string[] {
  const seen = new Set<string>();
  for (const item of items) {
    if (item.kind !== 'tool' || item.ok === false) continue;
    if (!/^(edit|write|multi_?edit|apply_patch|create|str_replace|create_file|edit_file|write_file)$/i.test(item.name)) continue;
    const args = (item.args ?? {}) as Record<string, unknown>;
    for (const key of ['path', 'file_path', 'filePath', 'file', 'target']) {
      const value = args[key];
      if (typeof value === 'string' && value.trim()) seen.add(value.trim());
    }
  }
  return [...seen];
}

/** What the summariser reads: the session's identity, its plan, its artifacts, the files it wrote, its transcript. */
export function handoffMaterial(source: HandoffSource): string {
  const files = filesTouched(source.items);
  return [
    `Session "${oneLine(source.title, 120)}" (${source.id}), backend ${source.backend}, model ${source.model ?? 'unknown'}.`,
    source.cwd ? `Folder: ${source.cwd}${source.branch ? ` (branch ${source.branch})` : ''}` : '',
    '',
    '<plan>',
    describePlan(source.plan),
    '</plan>',
    '',
    '<artifacts>',
    source.artifacts.trim() || 'None.',
    '</artifacts>',
    '',
    '<files_written_by_tools>',
    files.length ? files.join('\n') : 'None recorded.',
    '</files_written_by_tools>',
    '',
    '<transcript>',
    transcriptText(source.items, { limit: HANDOFF_TRANSCRIPT_ITEMS }),
    '</transcript>',
  ].filter((line, index, all) => line !== '' || all[index - 1] !== '').join('\n');
}

/**
 * The summary assembled without a model: used when no model can write one (no PI runtime, or the call failed). It
 * keeps the same sections, so the new agent reads the same shape either way.
 */
export function fallbackSummary(source: HandoffSource): string {
  const goal = source.plan.goal;
  const firstUser = source.items.find((item) => item.kind === 'user');
  const done = source.plan.todos.filter((todo) => todo.status === 'completed').map((todo) => `- ${todo.content}`);
  const open = source.plan.todos.filter((todo) => todo.status !== 'completed').map((todo) => `- ${todo.content}`);
  const unanswered = source.items
    .filter((item): item is Extract<TimelineItem, { kind: 'question' }> => item.kind === 'question')
    .filter((item) => !item.question.answeredAt)
    .map((item) => `- ${oneLine(item.question.question, 300)}`);
  const last = lastAssistantText(source.items);
  const files = filesTouched(source.items);
  return [
    '## Goal',
    goal ? `${goal.objective}${goal.doneWhen ? ` (done when: ${goal.doneWhen})` : ''}` : firstUser?.kind === 'user' ? oneLine(firstUser.text, 600) : 'None.',
    '',
    '## What was done',
    [...done, last ? `Last answer: ${oneLine(last, 900)}` : ''].filter(Boolean).join('\n') || 'None.',
    '',
    '## Decisions',
    'Not summarised (no model wrote this hand-off): read the old session for them.',
    '',
    '## Files touched',
    files.length ? files.map((file) => `- ${file}`).join('\n') : 'None.',
    '',
    '## Open questions',
    unanswered.length ? unanswered.join('\n') : 'None.',
    '',
    '## Next steps',
    open.length ? open.join('\n') : 'None recorded.',
  ].join('\n');
}

/** The new session's first prompt: the hand-off block, then what to do with it. */
export function handoffPrompt(input: {
  from: { id: string; title: string; backend: string; model: string | null };
  to: { backend: string; model: string | null };
  summary: string;
  /** How the summary was written: a model's name, or null for the assembled fallback. */
  summarisedBy: string | null;
}): string {
  const fromModel = input.from.model ?? 'unknown model';
  const toModel = input.to.model ?? 'the default model';
  return [
    `<handoff from="${input.from.id}">`,
    `This session continues "${oneLine(input.from.title, 120)}" (${input.from.id}), which ran on ${input.from.backend} / ${fromModel}.`
      + ` It now runs on ${input.to.backend} / ${toModel}, in the same folder.`,
    input.summarisedBy ? `Summary written by ${input.summarisedBy}:` : 'Summary assembled by howlness from the session (no model wrote it):',
    '',
    input.summary.trim(),
    '</handoff>',
    '',
    `You are taking over this work. The summary above is your starting point; for detail it leaves out, use read_session `
      + `with id ${input.from.id} (transcript, plan, artifacts). The old session is kept as it was: do not message it. `
      + 'Check the current state of the files before you change them, then carry on with the next steps. If the next '
      + 'step is unclear, say what you understood and ask the user.',
  ].join('\n');
}
