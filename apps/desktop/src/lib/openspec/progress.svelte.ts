import type { ChangeSummary, OpenSpecStep } from '@howlness/protocol';

const pickKey = (scopeId: string) => `howlness.openspec.panel.change.${scopeId}`;

/**
 * What the Sessions tab's OpenSpec progress column shares with the rest of an
 * OpenSpec folder's page: the change it shows (the scope header tags, the
 * Retro and OpenSpec artifacts tabs follow it) and the step whose questions
 * take the place of the chat (MAI Workstation's 💬 Q&A bubble).
 */
class ProgressView {
  /** The change picked per folder; null follows the newest change. */
  picks = $state<Record<string, string | null>>({});
  /** The change on screen and its summary, as the column last read it. */
  current = $state<{ scopeId: string; change: ChangeSummary } | null>(null);
  /** The step whose answered questions replace the chat, until closed or a session is opened. */
  qa = $state<{ scopeId: string; change: string; step: OpenSpecStep } | null>(null);

  /** Read-only, so `$derived` can call it: a pick not made this run comes from localStorage without being cached. */
  pick(scopeId: string): string | null {
    if (scopeId in this.picks) return this.picks[scopeId] ?? null;
    return localStorage.getItem(pickKey(scopeId));
  }

  choose(scopeId: string, change: string, remember = true): void {
    this.picks[scopeId] = change;
    if (remember) localStorage.setItem(pickKey(scopeId), change);
  }

  toggleQa(scopeId: string, change: string, step: OpenSpecStep): void {
    const same = this.qa && this.qa.scopeId === scopeId && this.qa.change === change && this.qa.step === step;
    this.qa = same ? null : { scopeId, change, step };
  }
}

export const progressView = new ProgressView();
