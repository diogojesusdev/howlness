import type { QuestionChoice } from '@howlness/protocol';

export interface AnswerParts {
  choices: QuestionChoice[];
  /** Indexes of the ticked choices. */
  picks: number[];
  /** Choices the user reworded inline, by index. */
  edits: Record<number, string>;
  /** What the user typed on top of (or instead of) the choices. */
  text: string;
}

/** The text a choice stands for: the user's own wording when they edited it, else the agent's. */
export function choiceText(choices: QuestionChoice[], edits: Record<number, string>, index: number): string {
  return (edits[index] ?? '').trim() || choices[index]?.label || '';
}

/**
 * The answer sent to the agent. One choice and no note is just that choice's text; several choices are a list;
 * a note goes after them, on its own paragraph. With nothing ticked the answer is the note alone.
 */
/** The choice labels a settled answer carries: one alone, or the picked ones as "- " lines, then any note. */
export function answeredChoiceLabels(answer: string | null | undefined): Set<string> {
  return new Set(String(answer ?? '').split(/\r?\n/).map((line) => line.replace(/^\s*-\s+/, '').trim()).filter(Boolean));
}

export function composeAnswer({ choices, picks, edits, text }: AnswerParts): string {
  const chosen = [...new Set(picks)]
    .filter((index) => index >= 0 && index < choices.length)
    .sort((a, b) => a - b)
    .map((index) => choiceText(choices, edits, index))
    .filter(Boolean);
  const note = text.trim();
  const list = chosen.length > 1 ? chosen.map((item) => `- ${item}`).join('\n') : (chosen[0] ?? '');
  return [list, note].filter(Boolean).join('\n\n');
}
