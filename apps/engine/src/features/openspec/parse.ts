import type { ArtifactInfo, OpenSpecStep, ReviewVerdict, TaskItem } from '@howlness/protocol';

/**
 * Pure readers of a change's artifacts, ported from the legacy tool's
 * `src/openspec.js` (PR discovery dropped: changes are found on disk). The
 * stage model is schema-aware: the artifact order comes from schema.ts.
 */

export const STEPS: OpenSpecStep[] = ['Propose', 'Apply', 'Archive'];

/** The artifact order the legacy tool hard-coded (the `tdd-workflow` schema), used when no order is given. */
export const DEFAULT_ARTIFACTS = ['clarify', 'proposal', 'specs', 'design', 'review', 'test-plan', 'tasks', 'verify'];

export function parseTasks(markdown: string | null | undefined): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const line of String(markdown ?? '').split(/\r?\n/)) {
    const match = /^\s*[-*]\s+\[([ xX])\]/.exec(line);
    if (!match) continue;
    total += 1;
    if (match[1] !== ' ') done += 1;
  }
  return { done, total };
}

// The verdict of review.md, read from the two canonical lines of the review template: `VERDICT: APPROVE |
// APPROVE_WITH_CHANGES | REVISE` and `CHANGES_APPLIED: yes | no | n/a`. The last of each line wins (later rounds
// override earlier ones). A review passes on APPROVE, or on APPROVE_WITH_CHANGES once its changes are applied.
const LINE_START = '^[\\s>*_`#-]*';
const VERDICT_LINE = new RegExp(`${LINE_START}VERDICT(?:\\s*\\([^)]*\\))?\\s*:[ \\t*_\`]*(APPROVE_WITH_CHANGES|APPROVE|REVISE)\\b`, 'gim');
const APPLIED_LINE = new RegExp(`${LINE_START}CHANGES_APPLIED\\s*:[ \\t*_\`]*(yes|no|n/a|not applicable)\\b`, 'gim');

const lastCapture = (regex: RegExp, text: string | null | undefined): string | null => [...String(text ?? '').matchAll(regex)].at(-1)?.[1] ?? null;

export function parseReview(markdown: string | null | undefined): ReviewVerdict {
  const verdict = (lastCapture(VERDICT_LINE, markdown)?.toUpperCase() ?? null) as ReviewVerdict['verdict'];
  const applied = lastCapture(APPLIED_LINE, markdown)?.toLowerCase() ?? null;
  const changesApplied = (applied === 'not applicable' ? 'n/a' : applied) as ReviewVerdict['changesApplied'];
  const passed = verdict === 'APPROVE' || (verdict === 'APPROVE_WITH_CHANGES' && changesApplied === 'yes');
  return { verdict, changesApplied, passed };
}

/**
 * The checkboxes of tasks.md: `section` is the nearest heading above the item
 * (its number stays), `depth` the indentation level of a sub-task.
 */
export function parseTaskItems(markdown: string | null | undefined): { items: TaskItem[]; done: number; total: number } {
  const items: TaskItem[] = [];
  let section = '';
  String(markdown ?? '').split(/\r?\n/).forEach((raw, index) => {
    const heading = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(raw);
    if (heading) {
      section = heading[1] ?? '';
      return;
    }
    const match = /^(\s*)[-*]\s+\[([ xX])\]\s*(.*)$/.exec(raw);
    if (!match) return;
    const indent = (match[1] ?? '').replace(/\t/g, '    ').length;
    items.push({ line: index + 1, text: (match[3] ?? '').trim(), done: match[2] !== ' ', depth: Math.min(Math.floor(indent / 2), 3), section });
  });
  const done = items.filter((item) => item.done).length;
  return { items, done, total: items.length };
}

/**
 * The task a message called "10.3". tasks.md usually numbers its items in their text (`- [ ] 10.3 Run verify`); when it
 * does not, the number means the 3rd checkbox under the section that starts with `10`.
 */
export function findTask(items: TaskItem[], id: string): TaskItem | null {
  const wanted = String(id ?? '').trim().replace(/\.$/, '');
  if (!/^\d+(\.\d+)*$/.test(wanted)) return null;
  const numberOf = (item: TaskItem) => /^(?:\*\*|__)?(\d+(?:\.\d+)*)\.?(?=\s|\*|_|:|\)|$)/.exec(item.text)?.[1];
  const numbered = items.find((item) => numberOf(item) === wanted);
  if (numbered) return numbered;
  const [major = '', minor = ''] = wanted.split('.');
  if (!minor || wanted.split('.').length !== 2) return null;
  const inSection = items.filter((item) => item.depth === 0 && new RegExp(`^${major}[.)\\s]`).test(`${item.section} `));
  if (inSection.some((item) => numberOf(item))) return null;
  return inSection[Number(minor) - 1] ?? null;
}

const PROPOSE_LABELS: Record<string, string> = {
  clarify: 'Clarifying',
  proposal: 'Proposal',
  specs: 'Specs',
  design: 'Design',
  'test-plan': 'Test plan',
};

const titleCase = (id: string) => id.replace(/[-_]+/g, ' ').replace(/^\w/, (char) => char.toUpperCase());

export interface SummarizeInput {
  archived?: boolean;
  /** Artifact ids that exist in the change folder. */
  present?: string[];
  tasks?: { done: number; total: number } | null;
  /** parseReview of review.md (only set when the file exists). */
  review?: ReviewVerdict | null;
  /** Artifact ids in schema order (default: The legacy tool's tdd-workflow order). */
  artifacts?: string[];
}

export interface ChangeStage {
  step: OpenSpecStep;
  stepIndex: number;
  label: string;
  allDone: boolean;
  tasks: { done: number; total: number } | null;
  files: Array<Pick<ArtifactInfo, 'id' | 'present' | 'done' | 'total'>>;
  review: ReviewVerdict | null;
}

/**
 * Where a change stands. The bar is Propose → Apply → Archive: every artifact
 * before `tasks` is Propose; tasks, verify and ticked tasks are Apply; an
 * archived change is Archive. The label names the furthest artifact written.
 */
export function summarize({ archived = false, present = [], tasks = null, review = null, artifacts = DEFAULT_ARTIFACTS }: SummarizeInput): ChangeStage {
  if (archived) return { step: 'Archive', stepIndex: 2, label: 'Archived', allDone: true, tasks: null, files: [], review: null };
  const has = (id: string) => present.includes(id);
  const taskCount = tasks?.total ? tasks : null;
  const tasksComplete = !!taskCount && taskCount.done === taskCount.total;
  const hasReview = artifacts.includes('review') && has('review');
  const reviewed = hasReview ? (review ?? parseReview('')) : null;

  let label = 'Started';
  let stepIndex = 0;
  if (has('tasks') || has('verify')) {
    stepIndex = 1;
    if (has('verify')) label = 'Verifying';
    else if (tasksComplete) label = artifacts.includes('verify') ? 'Ready to verify' : 'Ready to archive';
    else if (taskCount?.done) label = 'Applying';
    else label = 'Ready to apply';
  } else {
    const tasksAt = artifacts.indexOf('tasks');
    const before = tasksAt < 0 ? artifacts : artifacts.slice(0, tasksAt);
    const furthest = [...before].reverse().find(has);
    if (furthest === 'review') label = reviewed?.passed ? 'Reviewed' : 'In review';
    else if (furthest) label = PROPOSE_LABELS[furthest] ?? titleCase(furthest);
  }

  const files = artifacts.map((id) => ({
    id,
    present: has(id),
    ...(id === 'tasks' && taskCount ? { done: taskCount.done, total: taskCount.total } : {}),
  }));
  return { step: STEPS[stepIndex]!, stepIndex, label, allDone: false, tasks: taskCount, files, review: reviewed };
}
