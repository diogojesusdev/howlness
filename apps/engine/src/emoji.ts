import type { SessionKind } from '@howlness/protocol';

/**
 * The emoji a session is shown with. The agent picks a real one early (it is
 * asked to call set_session_emoji on its first turn); until then a session still
 * gets the emoji of its kind or preset, so every row has one to show.
 */
const PRESET_EMOJI: Record<string, string> = {
  orchestrator: '🧭',
  'code-reviewer': '🔍',
  developer: '🛠️',
  explorer: '🗺️',
  default: '💬',
};

const KIND_EMOJI: Record<SessionKind, string> = {
  work: '💬',
  orchestrator: '🧭',
  temporary: '🏃',
  review: '🔍',
};

/** The change master's own face, next to the orchestrator's compass. */
const CHANGE_MASTER_EMOJI = '🎯';

export function defaultEmoji(kind: SessionKind, presetId?: string | null, changeMaster = false): string {
  if (changeMaster && kind === 'orchestrator') return CHANGE_MASTER_EMOJI;
  // Orchestrators, reviews and run sessions say more about their kind than about the preset they happen to use.
  if (kind !== 'work') return KIND_EMOJI[kind] ?? '💬';
  return PRESET_EMOJI[String(presetId ?? '')] ?? KIND_EMOJI.work;
}

const SEGMENTER = new Intl.Segmenter('en', { granularity: 'grapheme' });

/**
 * The first emoji of a model-supplied string, or null when there is none.
 * Graphemes keep one emoji whole (a skin tone or a joined family is one), and
 * the pictograph check stops a stray letter from becoming a session's identity.
 */
export function firstEmoji(input: unknown): string | null {
  const text = String(input ?? '').trim();
  if (!text) return null;
  const grapheme = [...SEGMENTER.segment(text)][0]?.segment ?? '';
  if (!grapheme) return null;
  return /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(grapheme) ? grapheme : null;
}
