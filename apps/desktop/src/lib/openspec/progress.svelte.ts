import type { ChangeSummary } from '@howlness/protocol';
import type { ClarifyQuestion } from './clarifyQuestions';

const pickKey = (scopeId: string) => `howlness.openspec.panel.change.${scopeId}`;
type ChangeKey = { scopeId: string; change: string };

/**
 * What the Sessions tab's OpenSpec columns (the Overview, and the hidden progress column) share with the rest of an
 * OpenSpec folder's page: the change it shows (the scope header tags, the
 * Retro and OpenSpec artifacts tabs follow it) and the Clarify Q&A that can
 * take the place of the chat.
 */
class ProgressView {
  /** The change picked per folder; null follows the newest change. */
  picks = $state<Record<string, string | null>>({});
  /** The change on screen and its summary, as the column last read it. */
  current = $state<{ scopeId: string; change: ChangeSummary } | null>(null);
  clarifications = $state<ChangeKey & { questions: ClarifyQuestion[] } | null>(null);
  qa = $state<ChangeKey | null>(null);

  get openQa() {
    const { qa, clarifications } = this;
    return qa && clarifications?.scopeId === qa.scopeId && clarifications.change === qa.change && clarifications.questions.length
      ? clarifications : null;
  }

  /** Read-only, so `$derived` can call it: a pick not made this run comes from localStorage without being cached. */
  pick(scopeId: string): string | null {
    if (scopeId in this.picks) return this.picks[scopeId] ?? null;
    return localStorage.getItem(pickKey(scopeId));
  }

  choose(scopeId: string, change: string, remember = true): void {
    this.picks[scopeId] = change;
    if (remember) localStorage.setItem(pickKey(scopeId), change);
  }

  toggleQa(scopeId: string, change: string): void {
    const same = this.openQa?.scopeId === scopeId && this.openQa.change === change;
    this.qa = same ? null : { scopeId, change };
  }
}

export const progressView = new ProgressView();
