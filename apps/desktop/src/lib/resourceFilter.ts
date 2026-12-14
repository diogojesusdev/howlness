/**
 * The text filter of the skills, agents and MCP lists (Configure and a workspace's Capabilities). A resource matches when
 * every word of the query appears in one of its fields, in any order and any case.
 */
export function matches(query: string, ...fields: Array<string | null | undefined>): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = fields.filter((field): field is string => !!field).join('\n').toLowerCase();
  return words.every((word) => text.includes(word));
}

export interface TabCount {
  id: string;
  /** How many of its resources the filter keeps (all of them when there is no filter). */
  count: number;
}

/**
 * The tab to show. The reader's pick stands, unless a filter left it empty while another tab still has matches: then the
 * first tab with matches is shown, so a filter never leaves the list blank next to tabs that have what was asked for.
 */
export function activeTab(tabs: readonly TabCount[], chosen: string | null | undefined, filtering: boolean): string {
  const picked = tabs.find((tab) => tab.id === chosen) ?? tabs[0];
  if (!picked) return '';
  if (filtering && picked.count === 0) return tabs.find((tab) => tab.count > 0)?.id ?? picked.id;
  return picked.id;
}
