/** The three ways the Change graph folds the Code rows and their controls into the drawing. */
export type GraphCodeDesign = 'lanes' | 'inspector' | 'cards';

export interface GraphCodeDesignOption {
  id: GraphCodeDesign;
  index: number;
  label: string;
  summary: string;
}

export const GRAPH_CODE_DESIGNS: readonly GraphCodeDesignOption[] = [
  { id: 'lanes', index: 1, label: 'Lanes', summary: 'Each repo’s code row and actions sit on its branch.' },
  { id: 'inspector', index: 2, label: 'Inspector', summary: 'Compact graph; the picked step and its repo’s code share one inspector.' },
  { id: 'cards', index: 3, label: 'Cards', summary: 'One card per repo, with its code details and steps together.' },
];

export const DEFAULT_GRAPH_CODE_DESIGN: GraphCodeDesign = 'lanes';

const IDS = new Set<string>(GRAPH_CODE_DESIGNS.map((option) => option.id));

/** Saved per workspace, so trying another layout does not change the other workspaces' view. */
export function graphCodeDesignKey(scopeId: string): string {
  return `howlness.openspec.graph-code-design.${scopeId}`;
}

export function graphCodeDesignOf(saved: string | null | undefined): GraphCodeDesign {
  return saved && IDS.has(saved) ? saved as GraphCodeDesign : DEFAULT_GRAPH_CODE_DESIGN;
}
