import type { LocalEnvService } from '@howlness/protocol';

/**
 * The words the Code section uses about a repo's environment services: the state of one service, whether it counts as
 * live, and its full story for the tooltip. Shared by the env rows, the start/stop popover and the Change graph's lane
 * boxes so the same service reads the same in all of them.
 */

export const ENV_STATUS_TEXT: Record<LocalEnvService['status'], string> = {
  running: 'running', unhealthy: 'not healthy', starting: 'starting', stopped: 'stopped', unknown: 'unknown',
};

/** A service that is up, or on its way: Start has nothing to do and Stop may have. */
export const envServiceLive = (service: LocalEnvService): boolean => service.status === 'running' || service.status === 'unhealthy' || service.status === 'starting';

/**
 * The state word beside the controls, or null when the control already says it: a Start button on a stopped, startable
 * local service and a Stop button on a running one need no "stopped" or "running" written next to them.
 */
export function envStateWord(service: LocalEnvService): string | null {
  if (!service.remote && ((service.status === 'running' && service.canStop) || (service.status === 'stopped' && service.canStart))) return null;
  return ENV_STATUS_TEXT[service.status];
}

/** A service's full story for its tooltip: what it is, where it runs, why it stands as it does. */
export function envServiceTip(service: LocalEnvService): string {
  return [
    `${service.name} (${service.remote ? 'K8S Env, in the cluster: the app only checks its address' : 'Local Env, on this computer'})`,
    service.detail,
    service.repo ? `Repo: ${service.repo}` : null,
    service.namespace ? `Namespace: ${service.namespace}` : null,
    service.deployment ? `Deployment: ${service.deployment}` : null,
    service.feature ? `Feature: ${service.feature}` : null,
    service.stale ? `Started ${service.stale.since}: ${service.stale.reason}. Reload it to run the current code — nothing restarts by itself.` : null,
  ].filter(Boolean).join('\n');
}

/** The command a Start or Stop runs, as the popover shows it before the user presses; null when it stops by port. */
export function envRunCommand(service: LocalEnvService, action: 'start' | 'stop'): string | null {
  if (action === 'start') return service.startCommand;
  return service.stopCommand;
}
