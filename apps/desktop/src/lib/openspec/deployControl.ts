import type { DeployMode, DeployWorkflow, DeployWorkflowChoice, WorkflowInput } from '@howlness/protocol';

/** A repo's deploy mode as the control reads it: 'push' or 'manual', or null when the user has not picked one yet. */
export type DeployModeState = DeployMode | null;

/** The glyph of the deploy-mode control: a ticked checkbox when the repo deploys on push, an empty one otherwise. */
export function deployControlIcon(mode: DeployModeState): 'square-check' | 'square' {
  return mode === 'push' ? 'square-check' : 'square';
}

/**
 * The glyph of one option in the deploy-mode popover: ticked only when it is the repo's current mode. A repo with no
 * chosen mode ticks neither option, and an option the popover offers to switch to is not ticked.
 */
export function deployOptionIcon(option: DeployMode, mode: DeployModeState): 'square-check' | 'square' {
  return mode === option ? 'square-check' : 'square';
}

/** The label of a repo's deploy-mode control in the Code row. */
export function deployControlLabel(mode: DeployModeState): string {
  return mode === 'push' ? 'Deploys on push' : mode === 'manual' ? 'Manual deploy' : 'Deploy mode';
}

/** Its tooltip, naming the repo and what pressing does. */
export function deployControlTip(name: string, mode: DeployModeState): string {
  if (mode === 'push') return `${name} deploys on push: pushed work may need the K8s services re-linked once CI passes. Press to switch to a manual deploy.`;
  if (mode === 'manual') return `Deploy ${name} manually: the GitHub Actions workflow and its inputs. Press to open the manual deploy.`;
  return `Choose how ${name} deploys: automatically on push, or configure a manual deploy workflow.`;
}

/** Whether the row offers "Mark deployed" beside the mode control: only in manual mode, with pushed work to cover. */
export function showsMarkDeployed(repo: { target?: unknown; deployMode?: DeployMode | null; manualDeployPending?: boolean }): boolean {
  return !!repo.target && repo.deployMode === 'manual' && !!repo.manualDeployPending;
}

/**
 * The workflow the picker starts on: the repo's remembered one when this branch still offers it, else the first.
 */
export function deployInitialWorkflow(workflows: Array<Pick<DeployWorkflow, 'path'>>, remembered: Pick<DeployWorkflowChoice, 'workflow'> | null | undefined): string {
  return workflows.some((item) => item.path === remembered?.workflow) ? remembered!.workflow : workflows[0]?.path ?? '';
}

/**
 * The remembered input values that belong to one workflow: the repo's remembered inputs count only for the workflow they
 * were given to. Switching the Workflow select therefore starts the new workflow from its own defaults instead of
 * applying the previous workflow's values by matching input name.
 */
export function deployWorkflowValues(path: string, remembered: Pick<DeployWorkflowChoice, 'workflow' | 'inputs'> | null | undefined): Record<string, string> {
  return remembered && remembered.workflow === path ? { ...remembered.inputs } : {};
}

/** One input of a manual-deploy workflow as the popover's form holds it: label, type, its value and its options. */
export interface DeployField {
  name: string;
  type: WorkflowInput['type'];
  required: boolean;
  /** The value sent: a boolean is "true" or "false", a choice one of its options. */
  value: string;
  options: string[];
  hint: string | null;
}

/**
 * The inputs form for a workflow: remembered values from the last run win over the workflow's defaults, which win over
 * an empty value (a boolean starts at `false`, a choice at its first option). Everything stays editable.
 */
export function deployFields(workflow: Pick<DeployWorkflow, 'inputs'>, remembered: Record<string, string> | null | undefined): DeployField[] {
  return workflow.inputs.map((input) => {
    const saved = remembered && input.name in remembered ? String(remembered[input.name] ?? '') : null;
    const fallback = input.default ?? (input.type === 'boolean' ? 'false' : input.type === 'choice' ? (input.options[0] ?? '') : '');
    return {
      name: input.name,
      type: input.type,
      required: input.required,
      value: saved ?? fallback,
      options: input.options,
      hint: input.description,
    };
  });
}

/** What is sent to GitHub (every input a string, a boolean `true`/`false`) and which required inputs are still empty. */
export function deployInputs(fields: DeployField[]): { inputs: Record<string, string>; missing: string[] } {
  const inputs: Record<string, string> = {};
  const missing: string[] = [];
  for (const field of fields) {
    const value = field.type === 'boolean' ? (field.value === 'true' ? 'true' : 'false') : field.value;
    inputs[field.name] = value;
    if (field.required && !value.trim()) missing.push(field.name);
  }
  return { inputs, missing };
}

/** The status word of a dispatched run, as the popover shows it. */
export function deployRunText(run: { status: string; conclusion: string | null }): string {
  if (run.status !== 'completed') return run.status === 'queued' || run.status === 'waiting' || run.status === 'pending' ? 'Queued…' : 'Running…';
  return run.conclusion === 'success' ? 'Deployed' : run.conclusion ? `Failed (${run.conclusion})` : 'Finished';
}
