import { describe, expect, it } from 'vitest';
import { backdropPress } from './backdropPress';

const backdrop = {};
const inside = {};
const at = (target: object) => ({ target: target as EventTarget, currentTarget: backdrop as EventTarget });

describe('backdrop press', () => {
  it('closes when the press and the click are both on the backdrop', () => {
    const press = backdropPress();
    press.down(at(backdrop));
    expect(press.closes(at(backdrop))).toBe(true);
  });

  it('does not close when the press began inside the dialog and was released over the backdrop', () => {
    const press = backdropPress();
    press.down(at(inside));
    expect(press.closes(at(backdrop))).toBe(false);
  });

  it('forgets the press after a click, so a stale one cannot close the next time', () => {
    const press = backdropPress();
    press.down(at(backdrop));
    press.closes(at(backdrop));
    expect(press.closes(at(backdrop))).toBe(false);
  });
});
