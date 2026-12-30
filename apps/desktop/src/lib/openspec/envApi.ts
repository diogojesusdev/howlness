import type {
  AddressedStatus,
  PrCommentItem,
  RunbookEnv,
  ChangePrComments,
  ChangeReviewText,
  ChangeReviews,
  FeatureLinkResult,
  FeatureLinkReview,
  LocalEnvActionInput,
  LocalEnvActionResult,
  LocalEnvLink,
  LocalEnvSessionInput,
  LocalEnvStatus,
  PrCodeWindow,
  SessionSummary,
} from '@howlness/protocol';
import { api } from '../api';

/** Client calls of the change's local environment and PR comments (Phase 5.2/5.5). */

const changeBase = (scopeId: string, change: string) => `/api/scopes/${encodeURIComponent(scopeId)}/openspec/changes/${encodeURIComponent(change)}`;

export async function fetchEnv(scopeId: string, change: string): Promise<LocalEnvStatus> {
  return api.cachedGet<LocalEnvStatus>(`${changeBase(scopeId, change)}/env`, 10_000);
}

/** Start, stop, link or unlink, as env.json says; the engine refuses anything else. */
export async function envAction(scopeId: string, change: string, input: LocalEnvActionInput): Promise<LocalEnvActionResult> {
  return api.post<LocalEnvActionResult>(`${changeBase(scopeId, change)}/env`, input);
}

/** Starts a K8s env session to discover or set up the environment. */
export async function envSession(scopeId: string, change: string, input: LocalEnvSessionInput): Promise<SessionSummary> {
  return (await api.post<{ session: SessionSummary }>(`${changeBase(scopeId, change)}/env/session`, input)).session;
}

type ClusterRequest =
  | { action: 'contexts' }
  | { action: 'review'; context: string }
  | { action: 'approve'; confirmation: string }
  | { action: 'link' | 'unlink' | 'read'; approval: string };

export function clusterLink(scopeId: string, change: string, link: LocalEnvLink, input: Extract<ClusterRequest, { action: 'contexts' }>): Promise<string[]>;
export function clusterLink(scopeId: string, change: string, link: LocalEnvLink, input: Extract<ClusterRequest, { action: 'review' }>): Promise<FeatureLinkReview>;
export function clusterLink(scopeId: string, change: string, link: LocalEnvLink, input: Exclude<ClusterRequest, { action: 'contexts' | 'review' }>): Promise<FeatureLinkResult>;
export function clusterLink(scopeId: string, change: string, link: LocalEnvLink, input: ClusterRequest): Promise<string[] | FeatureLinkReview | FeatureLinkResult> {
  return api.post(`${changeBase(scopeId, change)}/env/cluster-link`, { ...input, link: link.id, from: link.from, to: link.to });
}

export async function fetchRunbook(scopeId: string, change: string): Promise<{ text: string; at: string; path: string; etag: string }> {
  return api.get<{ text: string; at: string; path: string; etag: string }>(`${changeBase(scopeId, change)}/env/runbook`);
}

/** Saves the runbook; a 409 says it changed on disk since `etag`. */
export async function saveRunbook(scopeId: string, change: string, text: string, etag: string, force: boolean): Promise<{ etag: string }> {
  return api.put<{ etag: string }>(`${changeBase(scopeId, change)}/env/runbook`, { text, etag, force });
}

const repoRunbookUrl = (scopeId: string, change: string, repo: string, env: RunbookEnv) => `${changeBase(scopeId, change)}/env/runbooks/${encodeURIComponent(repo)}?env=${env}`;

/** One repo's runbook of one environment (`runbooks/<repo>.<env>.md` of the change's env folder); 404 until it is written. */
export async function fetchRepoRunbook(scopeId: string, change: string, repo: string, env: RunbookEnv): Promise<{ text: string; at: string; path: string; etag: string }> {
  return api.get<{ text: string; at: string; path: string; etag: string }>(repoRunbookUrl(scopeId, change, repo, env));
}

/** Saves one repo's runbook; an empty `etag` creates it, a 409 says it changed on disk. */
export async function saveRepoRunbook(scopeId: string, change: string, repo: string, env: RunbookEnv, text: string, etag: string, force: boolean): Promise<{ etag: string }> {
  return api.put<{ etag: string }>(repoRunbookUrl(scopeId, change, repo, env), { text, etag: etag || undefined, force });
}

/** The change's env.json (the manifest of its env folder), as text with its version, for the runbook's env.json view. */
export async function fetchManifest(scopeId: string, change: string): Promise<{ text: string; at: string; path: string; etag: string }> {
  return api.get<{ text: string; at: string; path: string; etag: string }>(`${changeBase(scopeId, change)}/env/manifest`);
}

/** Saves env.json; the engine validates it with the reader the app uses (400 with the reason) and a 409 says it changed on disk. */
export async function saveManifest(scopeId: string, change: string, text: string, etag: string, force: boolean): Promise<{ etag: string }> {
  return api.put<{ etag: string }>(`${changeBase(scopeId, change)}/env/manifest`, { text, etag, force });
}

export async function fetchServiceLog(scopeId: string, change: string, service: string): Promise<{ text: string; path: string }> {
  return api.get<{ text: string; path: string }>(`${changeBase(scopeId, change)}/env/log?service=${encodeURIComponent(service)}`);
}

/** The change's review documents (one Markdown file per repo, written by a Code review run). */
export async function fetchChangeReviews(scopeId: string, change: string): Promise<ChangeReviews> {
  return api.get<ChangeReviews>(`${changeBase(scopeId, change)}/reviews`);
}

/** The text of one of them. */
export async function fetchReviewText(scopeId: string, change: string, name: string): Promise<ChangeReviewText> {
  return api.get<ChangeReviewText>(`${changeBase(scopeId, change)}/reviews/${encodeURIComponent(name)}`);
}

export async function fetchPrComments(scopeId: string, change: string): Promise<ChangePrComments> {
  return api.cachedGet<ChangePrComments>(`${changeBase(scopeId, change)}/pr-comments`, 60_000);
}

/** Lines `from`..`to` of a file of one pull request's checkout, to show around a comment. */
export async function fetchPrCode(scopeId: string, change: string, name: string, file: string, from: number, to: number): Promise<PrCodeWindow> {
  const query = new URLSearchParams({ name, path: file, from: String(from), to: String(to) });
  return api.get<PrCodeWindow>(`${changeBase(scopeId, change)}/pr-comments/code?${query}`);
}

/** Starts the read-only `pr-comment-triage` session of one pull request of the change (its open comments, or `ids`). */
export async function triagePrComments(scopeId: string, change: string, name: string, ids?: string[]): Promise<SessionSummary> {
  return (await api.post<{ session: SessionSummary }>(`${changeBase(scopeId, change)}/pr-comments/triage`, { name, ids })).session;
}

/** Marks one review comment addressed (or clears the mark) through the same review store as PR Reviews. */
export async function markPrCommentAddressed(scopeId: string, checkout: string, item: Pick<PrCommentItem, 'id' | 'kind' | 'commentId'>, status: AddressedStatus | null): Promise<void> {
  await api.post(`/api/scopes/${encodeURIComponent(scopeId)}/git/comments/addressed`, { checkout, id: item.id, kind: item.kind, commentId: item.commentId, status });
}
