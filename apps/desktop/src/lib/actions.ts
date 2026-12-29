import type { IconName } from './icons';

/**
 * What the app's buttons do, each written once: its icon, and whether it destroys something. A `Button`, `IconButton`
 * or `MenuItem` says `action="delete"` instead of picking an icon, so the same action cannot look different on two
 * screens. `words` is how the action is said on screen: `actions.test.ts` reads every button and refuses one whose words
 * name an action here but whose icon is another one. A new kind of action gets a row here first.
 */
export interface ActionLook {
  icon: IconName;
  /** Labels that mean this action. The first row that matches a label decides. */
  words: RegExp;
  /** Gone for good: red, and it asks first (`confirmAction`). */
  danger?: true;
  /** Icons a label with these words may also carry, each for a reason said beside it. */
  also?: readonly IconName[];
}

export const ACTIONS = {
  /** Where a thing opens says more than what is done: these come before the verbs. */
  'open-github': { icon: 'github', words: /^(?:Open|View|Show)\b.*\bGitHub\b/ },
  'open-vscode': { icon: 'open-vscode', words: /\bin VS Code\b/ },
  'open-explorer': { icon: 'open-explorer', words: /\bin (?:(?:the file )?explorer|finder)\b/i },
  'open-jira': { icon: 'jira', words: /\bin Jira\b/ },
  /** Has the AI review every open pull request of a Jira item, then compare them. */
  'review-all': { icon: 'scan-search', words: /^Review all\b/ },
  /** Leaves this page for a session. */
  'open-session': { icon: 'arrow-up-right', words: /^(?:Open|Go to) (?:the|this|hook) session\b/i },
  /** Moves a session onto the shared server. */
  'move-shared': { icon: 'upload', words: /^Move .*shared/i },
  /** Copies a shared session onto this computer. */
  'duplicate-local': { icon: 'download', words: /^(?:Duplicate|Fork|Copy) .*local/i },
  /** Puts a new thing in a list or a change. */
  add: { icon: 'plus', words: /^Add\b/, also: ['folder-plus' /* a folder or workspace */, 'message-square-plus' /* a comment */] },
  delete: { icon: 'trash', words: /^(?:Delete|Kill)\b/, danger: true },
  /** `x`: takes an entry out of a form that is not saved yet, or of a list that keeps the thing itself. */
  remove: { icon: 'trash', words: /^Remove\b/, danger: true, also: ['x'] },
  /** `x`: drops something that was never saved. */
  discard: { icon: 'undo', words: /^Discard\b/, also: ['x'] },
  /** Do it again. */
  refresh: { icon: 'rotate-cw', words: /^(?:Refresh|Reload|Restart|Retry|Run again|Look for .* again|Read .* again)\b/ },
  /** Back to how it was. */
  undo: { icon: 'undo', words: /^(?:Undo|Reset|Revert|Rewind|Follow .* again)\b/ },
  edit: { icon: 'pencil', words: /^(?:Edit|Rename)\b/, also: ['file-code'] /* the raw file behind a form */ },
  save: { icon: 'save', words: /^Save\b/ },
  copy: { icon: 'copy', words: /^Copy\b/, also: ['link-2'] /* a link to the thing, not the thing */ },
  /** Brings something onto this computer. `copilot` and `github` name where it comes from. */
  download: { icon: 'download', words: /^(?:Download|Install|Import)\b/, also: ['copilot', 'github'] },
  upload: { icon: 'upload', words: /^(?:Upload|Load)\b/ },
  archive: { icon: 'archive', words: /^Archive\b/ },
  /** Summarizes a session's conversation so it takes less of the context window. */
  compact: { icon: 'fold-vertical', words: /^Compact\b/ },
  /** Makes something go out to other people. */
  post: { icon: 'send', words: /^(?:Post|Send (?:reply|now)|Publish)\b/, also: ['zap'] /* now, before the turn that is running ends */ },
  ask: { icon: 'messages', words: /^Ask\b/ },
  /** Gives findings or work to another session to act on. */
  handoff: { icon: 'handoff', words: /^Hand (?:off|over)\b/ },
  quote: { icon: 'quote', words: /^Quote\b/ },
  /** Starts a side chat: a discardable conversation beside the open session (ADR-0058). */
  'side-chat': { icon: 'message-square-plus', words: /^(?:New|Start)\b.*\bside chat\b/i },
  /** Turns a side chat into a normal session of the workspace. */
  keep: { icon: 'git-fork', words: /^Keep\b/ },
  attach: { icon: 'paperclip', words: /^Attach\b/ },
  /** Settings of a thing, or the page that has them. */
  settings: { icon: 'settings', words: /^Manage\b/ },
  stop: { icon: 'square', words: /^Stop(?! tracking)\b/, also: ['circle-stop'] /* in a list with ticks, where a hollow square reads as a checkbox */ },
  view: { icon: 'eye', words: /^View\b/ },
  /** Moves down the review to the next file not marked as viewed. */
  'next-unviewed': { icon: 'arrow-down', words: /^(?:Go to )?(?:the )?next (?:file|unviewed)\b/i },
  /** Closes, clears or cancels; it never deletes. */
  close: { icon: 'x', words: /^(?:Close|Dismiss)\b/, also: ['circle-slash'] /* a finding that is judged, not closed */ },
} as const satisfies Record<string, ActionLook>;

export type ActionName = keyof typeof ACTIONS;

const LOOKS: ReadonlyArray<[ActionName, ActionLook]> = Object.entries(ACTIONS) as Array<[ActionName, ActionLook]>;

/** The action a label names, or null when it is none of these. */
export const actionOf = (label: string): ActionName | null => LOOKS.find(([, look]) => look.words.test(label.trim()))?.[0] ?? null;

/** Whether a button that says `label` may carry `icon`. */
export function iconFits(label: string, icon: string): boolean {
  const name = actionOf(label);
  if (!name) return true;
  const look: ActionLook = ACTIONS[name];
  return look.icon === icon || (look.also ?? []).includes(icon as IconName);
}
