/**
 * What a stage does, in one plain sentence for someone who never used OpenSpec: shown under the stage's name wherever it
 * can be started (the step panel, "Other steps"). A user's own stage has none.
 */
const LINES: Record<string, string> = {
  Propose: 'Write down what will change and why, before any code.',
  Review: 'Check the plan for gaps and mistakes, and write the task list.',
  'Open PR': 'Put the plan up for your team to read on GitHub.',
  Apply: 'Write the code, one task at a time, and test it.',
  'Update change': 'Correct the plan so it says what the code now does.',
  'E2E Validation': 'Use the app as a person would and report what breaks.',
  'Code review': 'Read the new code for mistakes. Changes nothing.',
  'Code quality': 'Run the repo\'s own checks and report what fails. Changes nothing.',
  'Code security': 'Look for security holes in the new code. Changes nothing.',
  Checks: 'Run the picked checks side by side and write one report. Changes nothing.',
  Sync: 'Copy this change\'s rules into the main specs.',
  Archive: 'File the finished change away, once its work is merged.',
  'Quick archive': 'File it away now, without an agent.',
  Summary: 'Write a short summary of the change for other people.',
};

const BY_NAME = new Map(Object.entries(LINES).map(([name, line]) => [name.toLowerCase(), line]));

/** By the stage's name, whatever its case (a check is listed as "Code Review"), or by a button that names it ("Run Code Review"). */
export const stageLine = (stage: string | null | undefined): string | null =>
  BY_NAME.get((stage ?? '').trim().toLowerCase().replace(/^(?:run|start) /, '')) ?? null;
