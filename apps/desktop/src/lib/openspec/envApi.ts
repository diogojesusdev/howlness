import type {
  ChangePrComments,
  ChangeReviews,
  ChangeReviewText,
  LocalEnvActionInput,
  LocalEnvActionResult,
  LocalEnvSessionInput,
  LocalEnvStatus,
  SessionSummary,
} from '@howlness/protocol';
import { api } from '../api';

/** Client calls of the change's local environment, code-review documents and PR comments (Phase 5.2/5.5). */

const changeBase = (scopeId: string, change: string) => `/api/scopes/${encodeURIComponent(scopeId)}/openspec/changes/${encodeURIComponent(change)}`;

export async function fetchEnv(scopeId: string, change: string): Promise<LocalEnvStatus> {
  return api.get<LocalEnvStatus>(`${changeBase(scopeId, change)}/env`);
}

/** Start, stop, link or unlink, as env.json says; the engine refuses anything else. */
export async function envAction(scopeId: string, change: string, input: LocalEnvActionInput): Promise<LocalEnvActionResult> {
  return api.post<LocalEnvActionResult>(`${changeBase(scopeId, change)}/env`, input);
}

/** Starts one Feature env session for one job (find the deployment, link, unlink, read the cluster settings, link two services). */
export async function envSession(scopeId: string, change: string, input: LocalEnvSessionInput): Promise<SessionSummary> {
  return (await api.post<{ session: SessionSummary }>(`${changeBase(scopeId, change)}/env/session`, input)).session;
}

export async function fetchRunbook(scopeId: string, change: string): Promise<{ text: string; at: string; path: string }> {
  return api.get<{ text: string; at: string; path: string }>(`${changeBase(scopeId, change)}/env/runbook`);
}

export async function fetchServiceLog(scopeId: string, change: string, service: string): Promise<{ text: string; path: string }> {
  return api.get<{ text: string; path: string }>(`${changeBase(scopeId, change)}/env/log?service=${encodeURIComponent(service)}`);
}

export async function fetchReviews(scopeId: string, change: string): Promise<ChangeReviews> {
  return api.get<ChangeReviews>(`${changeBase(scopeId, change)}/reviews`);
}

export async function fetchReview(scopeId: string, change: string, name: string): Promise<ChangeReviewText> {
  return api.get<ChangeReviewText>(`${changeBase(scopeId, change)}/reviews/${encodeURIComponent(name)}`);
}

export async function fetchPrComments(scopeId: string, change: string): Promise<ChangePrComments> {
  return api.get<ChangePrComments>(`${changeBase(scopeId, change)}/pr-comments`);
}

/** Starts the read-only `pr-comment-triage` session of one pull request of the change (its open comments, or `ids`). */
export async function triagePrComments(scopeId: string, change: string, name: string, ids?: string[]): Promise<SessionSummary> {
  return (await api.post<{ session: SessionSummary }>(`${changeBase(scopeId, change)}/pr-comments/triage`, { name, ids })).session;
}
