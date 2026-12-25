import type { ScopeCapabilities, SettingsSection } from '@howlness/protocol';
import type { IconName } from './icons';
import type { SettingsSubTab } from './settingsHealth';

/**
 * The one settings page: the same list of sections for every workspace and for one of them. A section both levels have
 * keeps its name, icon and place, so switching the scope never moves what you are looking at.
 */
export type SettingsPageId = 'models' | 'github' | 'jira' | SettingsSection | 'permissions' | 'openspec' | 'you' | 'app' | 'headless';
export type WorkspaceSettingsId = SettingsSection | 'stages' | 'secrets';

export interface SettingsNavItem<T extends string> {
  id: T;
  label: string;
  icon: IconName;
  hint: string;
  /** The Setup check this section carries a mark for. */
  health?: SettingsSubTab;
}
export interface SettingsNavGroup<T extends string> { label: string; items: SettingsNavItem<T>[] }

/** What sessions can use: the order every list, tab and menu names them in. */
export const RESOURCE_SECTIONS: SettingsNavItem<SettingsSection>[] = [
  { id: 'skills', label: 'Skills', icon: 'blocks', hint: 'Instructions a session loads only when a task needs them' },
  { id: 'agents', label: 'Personas', icon: 'bot', hint: 'The specialist a session starts as' },
  { id: 'mcp', label: 'MCP servers', icon: 'plug', hint: 'Programs that add tools to a session' },
  { id: 'cli', label: 'CLI tools', icon: 'terminal', hint: 'Commands sessions may run, and how far each may go' },
  { id: 'hooks', label: 'Agentic hooks', icon: 'zap', hint: 'Prompts or commands that run at moments of a session' },
];

export const APP_SETTINGS: SettingsNavGroup<SettingsPageId>[] = [
  { label: 'Connections', items: [
    { id: 'headless', label: 'Shared server', icon: 'plug', hint: 'Connect to the Howlness server whose sessions show in the Workspace' },
    { id: 'models', label: 'Models', icon: 'cpu', hint: 'The backend, its key, and the models sessions start on', health: 'backend' },
    { id: 'github', label: 'GitHub', icon: 'github', hint: 'The GitHub CLI and its hosts', health: 'github' },
    { id: 'jira', label: 'Jira', icon: 'ticket', hint: 'Where issue keys link to', health: 'jira' },
  ] },
  { label: 'What sessions can use', items: RESOURCE_SECTIONS },
  { label: 'How sessions work', items: [
    { id: 'permissions', label: 'Permissions', icon: 'shield-check', hint: 'What runs without asking you' },
    { id: 'openspec', label: 'OpenSpec', icon: 'workflow', hint: 'Stages, their models and their prompts' },
    { id: 'you', label: 'Memory: about you', icon: 'memory', hint: 'What every session knows about you' },
  ] },
  { label: 'This app', items: [
    { id: 'app', label: 'App', icon: 'sliders', hint: 'Text size, VS Code, where howlness opens, versions' },
  ] },
];

export function workspaceSettings(openspec: boolean): SettingsNavGroup<WorkspaceSettingsId>[] {
  return [
    { label: 'What sessions can use', items: RESOURCE_SECTIONS },
    { label: 'How sessions work', items: [
      ...(openspec ? [{ id: 'stages' as const, label: 'OpenSpec', icon: 'workflow' as const, hint: 'Models per stage, and the OpenSpec version' }] : []),
      { id: 'secrets', label: 'Secrets', icon: 'key-round', hint: 'Values sessions here can use by name' },
    ] },
  ];
}

const RESOURCES = new Set<string>(RESOURCE_SECTIONS.map((item) => item.id));
export const isResourceSection = (id: string): id is SettingsSection => RESOURCES.has(id);

/** The section to land on when the scope changes: the same one where both have it, else its nearest relative. */
export const toWorkspaceSection = (id: SettingsPageId, openspec: boolean): WorkspaceSettingsId => (isResourceSection(id) ? id : id === 'openspec' && openspec ? 'stages' : 'skills');
export const toAppSection = (id: WorkspaceSettingsId): SettingsPageId => (isResourceSection(id) ? id : id === 'stages' ? 'openspec' : 'permissions');

/** How many entries of one section a workspace changed for itself. */
export function changedIn(caps: ScopeCapabilities | null, id: string, copilotBackend: boolean): number {
  if (!caps || !isResourceSection(id)) return 0;
  if (id === 'cli') return caps.cli.filter((tool) => tool.overrideMode).length;
  const own = caps[id].filter((row) => row.override && !(copilotBackend && row.kind !== 'agent' && row.origin === 'copilot')).map((row) => row.id);
  const off = copilotBackend ? (id === 'skills' ? caps.copilotOff?.skills : id === 'mcp' ? caps.copilotOff?.mcp : null) ?? [] : [];
  return new Set([...own, ...off]).size;
}
