/**
 * Open/closed state of the chat's collapsible pieces (a tool card, a run of tool calls, a thought), keyed by the
 * timeline item id instead of by where the piece happens to render. Streaming regroups the timeline (an entry moves
 * into a folded group, a group merges with the next run), which remounts components: state kept in a component, or
 * keyed by render index, is lost and the entry the reader just opened snaps shut. A choice the reader made always
 * beats the default.
 */
export type FoldMap = Record<string, boolean>;

export const resolveOpen = (map: FoldMap, id: string, fallback: boolean): boolean => map[id] ?? fallback;

export const withOpen = (map: FoldMap, id: string, open: boolean): FoldMap => (map[id] === open ? map : { ...map, [id]: open });
