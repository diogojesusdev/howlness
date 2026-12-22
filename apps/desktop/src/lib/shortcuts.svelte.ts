/**
 * The app's keyboard shortcuts: the list the "?" sheet shows and the global ones it acts on. A shortcut that belongs to
 * one control (save, find) is handled there; add it here too, so the sheet never misses one.
 */
export interface Shortcut { keys: string; does: string }
export const SHORTCUTS: ReadonlyArray<{ group: string; items: Shortcut[] }> = [
  { group: 'Anywhere', items: [
    { keys: 'Ctrl K', does: 'Search sessions, workspaces, settings and actions' },
    { keys: 'Ctrl 1–5', does: 'Sessions, Source control, Files, Artifacts, Terminal' },
    { keys: 'Ctrl \\', does: 'Calm view: hide the sidebar and the side panel' },
    { keys: '?', does: 'This list (when you are not typing)' },
    { keys: 'Esc', does: 'Close what is open on top' },
  ] },
  { group: 'Writing a prompt', items: [
    { keys: 'Enter', does: 'Send' },
    { keys: 'Shift Enter', does: 'New line' },
    { keys: '/  @  #', does: 'Insert a session, a file or a reference' },
    { keys: 'Tab', does: 'Take the highlighted suggestion' },
    { keys: '↑', does: 'Your earlier prompts, from the start of the box' },
  ] },
  { group: 'Reading and editing', items: [
    { keys: 'Ctrl F', does: 'Find in the conversation or the open document' },
    { keys: 'Ctrl S', does: 'Save the open document' },
    { keys: '[  ]', does: 'Previous and next finding in a check result' },
  ] },
  { group: 'Terminal', items: [{ keys: 'Ctrl Shift `', does: 'Open another shell' }] },
];

export type GlobalAction = { do: 'search' | 'calm' | 'shortcuts' } | { do: 'view'; index: number };

/** What a key press asks for anywhere in the app, or null. `typing`: the focus is in a field; `shell`: in a terminal. */
export function globalAction(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, at: { typing: boolean; shell: boolean }): GlobalAction | null {
  const mod = (event.ctrlKey || event.metaKey) && !event.altKey;
  if (mod && !event.shiftKey && !at.shell) {
    if (event.key.toLowerCase() === 'k') return { do: 'search' };
    if (event.key === '\\') return { do: 'calm' };
  }
  if (mod && !event.shiftKey && /^[1-5]$/.test(event.key)) return { do: 'view', index: Number(event.key) - 1 };
  if (event.key === '?' && !mod && !event.altKey && !at.typing && !at.shell) return { do: 'shortcuts' };
  return null;
}

/** Which of the app's own overlays is open. */
export const overlays = $state({ search: false, shortcuts: false });
