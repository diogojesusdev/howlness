import type { LocalEnvStatus, RunState, WorkspaceEnvLog, WorkspaceEnvRunbook, WorkspaceRunInput } from '@howlness/protocol';
import { api } from './api';

/**
 * The workspace environment of the Run button: the same env.json / RUNBOOK.md
 * a change has, without a change. `GET …/env` is what the run dialog shows;
 * the run routes themselves stay under `/run`, so the header keeps its state.
 */
const base = (scopeId: string) => `/api/scopes/${encodeURIComponent(scopeId)}`;

/** The environment as env.json describes it, probed now (short cache: the dialog opens on it). */
export function fetchWorkspaceEnv(scopeId: string): Promise<LocalEnvStatus> {
  return api.cachedGet<LocalEnvStatus>(`${base(scopeId)}/env`, 5_000);
}

export function fetchWorkspaceRunbook(scopeId: string): Promise<WorkspaceEnvRunbook> {
  return api.get<WorkspaceEnvRunbook>(`${base(scopeId)}/env/runbook`);
}

/** Saves the runbook; a 409 says it changed on disk since `etag` (an agent wrote it again). */
export function saveWorkspaceRunbook(scopeId: string, text: string, etag: string, force = false): Promise<{ etag: string }> {
  return api.put<{ etag: string }>(`${base(scopeId)}/env/runbook`, { text, etag, force });
}

export function fetchWorkspaceLog(scopeId: string, service: string): Promise<WorkspaceEnvLog> {
  return api.get<WorkspaceEnvLog>(`${base(scopeId)}/env/log?service=${encodeURIComponent(service)}`);
}

/** Starts what env.json describes; `confirm` is the exact list of start commands the dialog showed. */
export function startWorkspaceRun(scopeId: string, input: WorkspaceRunInput = {}): Promise<RunState> {
  return api.post<RunState>(`${base(scopeId)}/run`, input);
}

export function stopWorkspaceRun(scopeId: string): Promise<RunState> {
  return api.post<RunState>(`${base(scopeId)}/run/stop`, {});
}

/** Works the project out again with the current runbook in the agent's prompt. */
export function rediscoverWorkspaceRun(scopeId: string, input: WorkspaceRunInput = {}): Promise<RunState> {
  return api.post<RunState>(`${base(scopeId)}/run/rediscover`, input);
}
