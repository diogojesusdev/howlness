/** The glyph of the deploy-mode control: a checkbox, ticked when the repo deploys on push and empty for a manual deploy. */
export function deployControlIcon(deploysOnPush: boolean): 'square-check' | 'square' {
  return deploysOnPush ? 'square-check' : 'square';
}

/** The label of a repo's deploy-mode control in the Code row. */
export function deployControlLabel(deploysOnPush: boolean): string {
  return deploysOnPush ? 'Deploys on push' : 'Deploy manually';
}

/** Its tooltip, naming the repo and what pressing switches to. */
export function deployControlTip(name: string, deploysOnPush: boolean): string {
  return deploysOnPush
    ? `${name} deploys on push: pushed work may need the K8S services re-linked once CI passes. Press to switch to a manual deploy.`
    : `Deploy ${name} manually: pushed work needs a manual deploy and a mark after it. Press to switch to deploy on push.`;
}

/** Whether the row offers "Mark deployed" beside the mode control. */
export function showsMarkDeployed(repo: { target?: unknown; deploysOnPush?: boolean; manualDeployPending?: boolean }): boolean {
  return !!repo.target && !repo.deploysOnPush && !!repo.manualDeployPending;
}
