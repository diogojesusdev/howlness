/**
 * The workspace tabs that live behind the "more" button: which of them are shown and whether the button carries a dot.
 * Pure, so the rules are unit-tested: the active tab is always visible, even while the group is collapsed, and a
 * hidden tab that has something to say (a badge, an update) lights the button's dot.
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

export function overflowView<T extends OverflowTab>(tabs: T[], active: string, expanded: boolean): OverflowView<T> {
  const visible = expanded ? tabs : tabs.filter((tab) => tab.id === active);
  const hidden = tabs.filter((tab) => !visible.includes(tab));
  return { visible, hidden, dot: hidden.some(hasBadge) };
}

const KEY = 'howlness.workspaceTabsExpanded';

/** Whether the user left the extra tabs expanded; collapsed unless they said otherwise. */
export function readTabsExpanded(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): boolean {
  try {
    return storage?.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function writeTabsExpanded(expanded: boolean, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage): void {
  try {
    if (expanded) storage?.setItem(KEY, '1');
    else storage?.removeItem(KEY);
  } catch {
    // Storage is blocked: the choice only lasts until the window closes.
  }
}
