/**
 * Asks before something that cannot be taken back. The app's one confirmation, in place of the browser's
 * `window.confirm`: it names the thing in its title, says what is lost in one sentence, and its button repeats the verb.
 *
 *   if (!(await confirmAction({ title: 'Delete “Secret guard”?', body: 'Its file is removed.', action: 'Delete hook', tone: 'danger' }))) return;
 *
 * Something that CAN be taken back does not ask: do it, and offer Undo in the toast (`store.toast(level, text, undo)`).
 */
import type { IconName } from '../icons';
import { sharedInstance } from '../sharedInstance';

export interface ConfirmRequest {
  /** A question that names the thing: `Delete “Secret guard”?` */
  title: string;
  /** What happens, in a sentence or two. A blank line starts a new paragraph. */
  body?: string;
  /** A command or path shown as code under the body. */
  code?: string;
  /** What the button does, verb first: `Delete hook`, never `OK`. */
  action: string;
  cancel?: string;
  icon?: IconName;
  /** `danger` when something is lost: a red button, and Cancel holds the focus. */
  tone?: 'default' | 'danger';
}

class Confirms {
  current = $state<ConfirmRequest | null>(null);
  #answer: ((yes: boolean) => void) | null = null;

  ask(request: ConfirmRequest): Promise<boolean> {
    // A second question replaces the first, which counts as declined.
    this.#answer?.(false);
    this.current = request;
    return new Promise((resolve) => { this.#answer = resolve; });
  }
  answer(yes: boolean): void {
    const answer = this.#answer;
    this.#answer = null;
    this.current = null;
    answer?.(yes);
  }
}

export const confirms = sharedInstance('confirms', () => new Confirms());
export const confirmAction = (request: ConfirmRequest): Promise<boolean> => confirms.ask(request);

/** The question every editor asks before it drops what was typed. */
export const confirmDiscard = (what = 'your edits'): Promise<boolean> => confirmAction({
  title: `Discard ${what}?`,
  body: 'What you typed since the last save is lost.',
  action: 'Discard',
  cancel: 'Keep editing',
  icon: 'undo',
  tone: 'danger',
});
