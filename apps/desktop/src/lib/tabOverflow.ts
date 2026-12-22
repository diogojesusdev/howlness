/**
 * The workspace views that live in the tab row's More menu: which of them shows as a tab too, and whether More carries
 * a dot. Pure, so the rules are unit-tested: the open one always shows, and one in the menu that has something to say
 * (a badge, an update) lights the dot.
 */
export interface OverflowTab {
  id: string;
  /** A count, or `true` for a bare mark: the tab has something to show. */
  badge?: number | boolean;
}

export interface OverflowView<T extends OverflowTab> {
  visible: T[];
  hidden: T[];
  /** A hidden tab has a badge. */
  dot: boolean;
}

const hasBadge = (tab: OverflowTab) => tab.badge === true || (typeof tab.badge === 'number' && tab.badge > 0);

export function overflowView<T extends OverflowTab>(tabs: T[], active: string): OverflowView<T> {
  const visible = tabs.filter((tab) => tab.id === active);
  const hidden = tabs.filter((tab) => tab.id !== active);
  return { visible, hidden, dot: hidden.some(hasBadge) };
}
