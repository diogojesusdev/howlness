import { tick } from 'svelte';

/**
 * A modal's focus: the dialog takes it while it is open, and on close it goes back to the control that opened it —
 * but only when that control was reached by keyboard. A button keeps its :focus-visible state across the modal, and
 * Chrome turns it on for the still-focused control as soon as the modal is closed with Escape, drawing the 3px ring
 * on the borderless chip the user clicked. Returning focus after a keyboard open puts the reader where they were; a
 * mouse click leaves focus on the page, where it draws nothing.
 *
 * Use it from `onMount`: `onMount(() => modalFocus(() => dialog))`, with the dialog bound and `tabindex="-1"`.
 */
export function modalFocus(dialog: () => HTMLElement | null | undefined): () => void {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const keyboard = !!opener && opener.matches(':focus-visible');
  void tick().then(() => {
    const el = dialog();
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
  });
  return () => {
    if (keyboard && opener?.isConnected) opener.focus({ preventScroll: true });
  };
}
