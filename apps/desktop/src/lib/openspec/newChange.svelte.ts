import type { JiraRefInfo } from '@howlness/protocol';
import { store } from '../store.svelte';
import { newChangePrompt } from './changePick';

/**
 * The "New OpenSpec change" flow, in one place: the workspace header's "New change…" button and the OpenSpec workspace
 * row's + menu in the rail both call it, and `NewChangeHost` (mounted once in App.svelte) renders the Jira dialog
 * whichever button opened it. A workspace's Workspace Master opens (it is made on first use) with the new-change prompt in
 * its composer to edit; with a Jira site set, the dialog picks the PBI first and puts its URL in the prompt.
 */
class NewChangeFlow {
  /** The workspace whose Jira "pick the PBI" dialog is open, or null. */
  scopeId = $state<string | null>(null);

  /** The Jira site set in Settings, when one is configured. */
  get jiraBase(): string {
    return store.app?.settings.jiraBaseUrl?.trim() ?? '';
  }

  /**
   * "New change…" for a workspace (the header button or the rail's + menu). With a Jira site configured the dialog asks
   * for the PBI first; without one the Workspace Master opens with the plain prompt at once. From the rail the workspace may
   * not be the active one: `store.openWorkspaceMaster` switches to it, so the scope id is passed in, never read from the page.
   */
  open(scopeId: string | null | undefined): void {
    if (!scopeId) return;
    if (this.jiraBase) this.scopeId = scopeId;
    else void this.start(scopeId);
  }

  /** Opens the workspace's Workspace Master with the new-change prompt prefilled for the user to edit. */
  async start(scopeId: string | null | undefined, jiraUrl: string | null = null): Promise<boolean> {
    if (!scopeId) return false;
    try {
      const workspaceMaster = await store.openWorkspaceMaster(scopeId);
      store.prefillComposer(workspaceMaster.id, newChangePrompt(jiraUrl));
      return true;
    } catch (error) {
      store.toast('error', error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  /** The dialog picked a Jira issue: start with its URL, and close the dialog once the Workspace Master opened. */
  async confirm(scopeId: string, issue: JiraRefInfo): Promise<void> {
    if (await this.start(scopeId, issue.url) && this.scopeId === scopeId) this.scopeId = null;
  }

  close(): void {
    this.scopeId = null;
  }
}

export const newChange = new NewChangeFlow();
