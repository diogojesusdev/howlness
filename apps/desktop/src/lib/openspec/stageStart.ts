import type { SessionSummary } from '@howlness/protocol';
import { ApiError, type ApiClient } from '../api';

/** What the question needs to be asked; the tests replace it. */
type Ask = () => Promise<boolean>;

const askForPullRequests: Ask = async () => (await import('../ui/confirm.svelte')).confirmAction({
  title: 'Allow this workspace to open pull requests?',
  body: 'Its sessions can then push branches and use the GitHub CLI to change things on GitHub. You are asked once; Workspace settings takes it back.',
  action: 'Allow',
  icon: 'git-pull-request',
});

/**
 * Starts a stage. Open PR in a workspace whose sessions may only read GitHub asks for that first, once, and goes on
 * after a yes: found out by the agent, it is refused at the last step with everything already pushed.
 */
export async function postStage(api: Pick<ApiClient, 'post'>, scopeId: string, change: string, stage: string, input: object, ask: Ask = askForPullRequests): Promise<SessionSummary> {
  const scope = `/api/scopes/${encodeURIComponent(scopeId)}`;
  const start = async () => (await api.post<{ session: SessionSummary }>(`${scope}/openspec/changes/${encodeURIComponent(change)}/stages/${encodeURIComponent(stage)}`, input)).session;
  try {
    return await start();
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'pull-requests-off' || !(await ask())) throw error;
    await api.post(`${scope}/capabilities`, { kind: 'cli', ids: ['gh'], value: 'read-write' });
    return start();
  }
}
