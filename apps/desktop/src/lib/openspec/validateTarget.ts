import type { ValidationReport } from '@howlness/protocol';

/** What the workspace's Validate tab runs and shows for its picked change. */
export interface ValidationTarget {
  /** The change to validate (its plain name, active or archived), or null when no change is picked. */
  change: string | null;
  /** Shown in place of a report when there is nothing to validate. */
  hint: string | null;
  /** Whether there is a change to validate: Run again and the automatic run need one. */
  canRun: boolean;
}

/**
 * The validate target of the workspace tab's picked change: that change only, active or archived. With no change picked
 * (or a workspace with no changes) there is nothing to run and the panel says to pick a change.
 */
export function validationTarget(change: string | null | undefined): ValidationTarget {
  const name = String(change ?? '').trim() || null;
  return name ? { change: name, hint: null, canRun: true } : { change: null, hint: 'Pick a change to validate', canRun: false };
}

/**
 * The validation panel's heading: the change the report validated, else the picked change while it runs (or when there
 * is no report yet), else the given placeholder (`All changes and specs` for a whole-workspace run).
 */
export function validationHeading(report: Pick<ValidationReport, 'change'> | null, change: string | null | undefined, placeholder: string): string {
  return report?.change || String(change ?? '').trim() || placeholder;
}
