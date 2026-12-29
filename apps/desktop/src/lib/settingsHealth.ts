import { backendDefaults, type BackendId, type ModelInfo, type Settings } from '@howlness/protocol';

export type SettingsSeverity = 'error' | 'warning';
export type SettingsSection = 'setup' | 'general' | 'openspec' | 'you';
export type SettingsSubTab = 'backend' | 'github' | 'jira';

/** One problem the Settings page should mark on the tab and the TopBar button that owns it. */
export interface SettingsIssue {
  id: string;
  severity: SettingsSeverity;
  section: SettingsSection;
  subTab?: SettingsSubTab;
  text: string;
}

export interface SettingsHealthInput {
  backend?: BackendId;
  settings?: Partial<Settings> | null;
  /** The allowed catalogue of the active backend, as `/api/state` returns it. */
  models?: ReadonlyArray<Pick<ModelInfo, 'provider' | 'id'>> | null;
  openrouter?: boolean;
  openrouterKeyProblem?: { text?: string | null } | null;
  deepseek?: boolean;
  deepseekKeyProblem?: { text?: string | null } | null;
  mock?: boolean;
  copilot?: { installed?: boolean; signedIn?: boolean; error?: string | null; pathProblem?: string | null } | null;
  scopes?: ReadonlyArray<{ label: string; openspec?: { usesJira?: boolean } | null }> | null;
}

export interface HostsHealth {
  hosts: string[];
  available: { gh: boolean; hosts: string[] };
}

const BACKEND_LABEL: Record<BackendId, string> = {
  openrouter: 'OpenRouter',
  deepseek: 'DeepSeek',
  copilot: 'Copilot',
};

const modelRef = (model: Pick<ModelInfo, 'provider' | 'id'>): string => `${model.provider}/${model.id}`;

/**
 * The Settings health issues for the app state and the loaded GitHub hosts (null: not read yet). Jira missing is a
 * warning, and only when a workspace works with Jira; GitHub CLI missing or signed in to no host, the active backend not usable, and no usable model on the
 * active backend are errors. "No usable model" means the active backend's allowed catalogue is empty (including an
 * `allowedModels[backend]` list that matches no model in the catalogue), or the configured default model for that
 * backend is not in that catalogue.
 */
export function settingsHealth(app: SettingsHealthInput | null | undefined, hosts?: HostsHealth | null): SettingsIssue[] {
  if (!app) return [];
  const issues: SettingsIssue[] = [];
  const add = (issue: SettingsIssue) => issues.push(issue);
  const settings = app.settings ?? {};
  const backend: BackendId = app.backend ?? settings.backend ?? 'copilot';
  const label = BACKEND_LABEL[backend];

  if (backend === 'openrouter') {
    const problem = app.openrouterKeyProblem?.text ?? null;
    if (problem) add({ id: 'backend-key', severity: 'error', section: 'setup', subTab: 'backend', text: `OpenRouter key: ${problem}` });
    else if (!app.openrouter && !app.mock) add({ id: 'backend-key', severity: 'error', section: 'setup', subTab: 'backend', text: 'No OpenRouter API key: add one in Settings → Models.' });
  } else if (backend === 'deepseek') {
    const problem = app.deepseekKeyProblem?.text ?? null;
    if (problem) add({ id: 'backend-key', severity: 'error', section: 'setup', subTab: 'backend', text: `DeepSeek key: ${problem}` });
    else if (!app.deepseek && !app.mock) add({ id: 'backend-key', severity: 'error', section: 'setup', subTab: 'backend', text: 'No DeepSeek API key: add one in Settings → Models.' });
  } else {
    const copilot = app.copilot;
    if (!copilot || !copilot.installed) add({ id: 'backend-copilot', severity: 'error', section: 'setup', subTab: 'backend', text: 'GitHub Copilot CLI is not installed.' });
    else if (!copilot.signedIn) add({ id: 'backend-copilot', severity: 'error', section: 'setup', subTab: 'backend', text: 'GitHub Copilot CLI is not signed in.' });
    else if (copilot.pathProblem) add({ id: 'backend-copilot', severity: 'error', section: 'setup', subTab: 'backend', text: `Copilot CLI path: ${copilot.pathProblem}` });
    else if (copilot.error) add({ id: 'backend-copilot', severity: 'error', section: 'setup', subTab: 'backend', text: `Copilot CLI: ${copilot.error}` });
  }

  const models = app.models ?? [];
  const refs = new Set(models.map(modelRef));
  const allowed = settings.allowedModels?.[backend] ?? [];
  const configured = backendDefaults(settings, backend).model;
  if (models.length === 0) {
    add({
      id: 'no-model',
      severity: 'error',
      section: 'setup',
      subTab: 'backend',
      text: allowed.length
        ? `No usable model on ${label}: the allowed list has no model in this backend's catalogue.`
        : `No usable model on ${label}: no model is available for this backend.`,
    });
  } else if (configured && !refs.has(configured)) {
    add({ id: 'default-model-missing', severity: 'error', section: 'setup', subTab: 'backend', text: `The default model ${configured} is not available on ${label}.` });
  }

  if (hosts) {
    if (!hosts.available.gh) {
      add({ id: 'gh-missing', severity: 'error', section: 'setup', subTab: 'github', text: 'GitHub CLI (gh) is not installed: install it to connect GitHub.' });
    } else if (hosts.available.hosts.length === 0) {
      add({ id: 'gh-auth', severity: 'error', section: 'setup', subTab: 'github', text: 'GitHub CLI has no signed-in host (not signed in, or the sign-in expired): run gh auth login.' });
    }
  }

  // Jira is optional: only a workspace whose changes are named after Jira issues makes its absence worth a mark.
  const jiraUser = (app.scopes ?? []).find((scope) => scope.openspec?.usesJira);
  if (jiraUser && !String(settings.jiraBaseUrl ?? '').trim()) {
    add({ id: 'jira-missing', severity: 'warning', section: 'setup', subTab: 'jira', text: `${jiraUser.label} works with Jira, but no Jira address is set: its issue keys do not become links.` });
  }
  return issues;
}

const RANK: Record<SettingsSeverity, number> = { error: 0, warning: 1 };

export function worstSeverity(issues: readonly SettingsIssue[]): SettingsSeverity | null {
  return issues.reduce<SettingsSeverity | null>((worst, issue) => (worst === null || RANK[issue.severity] < RANK[worst] ? issue.severity : worst), null);
}

/** The issues of one section (or Setup sub-tab), and their worst severity; null when there are none. */
export function settingsHealthFor(
  issues: readonly SettingsIssue[],
  where: { section: SettingsSection; subTab?: SettingsSubTab },
): { severity: SettingsSeverity; issues: SettingsIssue[] } | null {
  const matched = issues.filter((issue) => issue.section === where.section && (where.subTab === undefined || issue.subTab === where.subTab));
  const severity = worstSeverity(matched);
  return severity ? { severity, issues: matched } : null;
}

/** One tooltip line per issue. */
export function settingsHealthTip(issues: readonly SettingsIssue[]): string {
  return issues.map((issue) => issue.text).join('\n');
}
