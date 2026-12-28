/**
 * Whether a click on a backdrop is a real "click outside". A press inside the dialog (selecting text in a field) that
 * is released over the backdrop makes the browser fire the click on the backdrop, the common ancestor; only a click whose
 * press also began on the backdrop closes the dialog.
 */
export function backdropPress(): { down: (event: Pick<Event, 'target' | 'currentTarget'>) => void; closes: (event: Pick<Event, 'target' | 'currentTarget'>) => boolean } {
  let pressed = false;
  return {
    down: (event) => { pressed = event.target === event.currentTarget; },
    closes: (event) => {
      const hit = pressed && event.target === event.currentTarget;
      pressed = false;
      return hit;
    },
  };
}
