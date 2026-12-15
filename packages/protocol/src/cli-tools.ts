/**
 * CLI tools: programs (`kubectl`, `aws`, `gh`, `git`) a session may run through its shell, with a mode the user sets
 * for each. They are the lean alternative to an MCP server: no tool list is added to the prompt, the agent just
 * runs the command, and the engine enforces the mode on every shell call.
 */

/** Whether sessions may use the tool: not at all, only commands that read, or anything (with the normal approvals). */
export type CliToolMode = 'disabled' | 'read-only' | 'read-write';

export const CLI_TOOL_MODES: readonly CliToolMode[] = ['disabled', 'read-only', 'read-write'];

export function isCliToolMode(value: unknown): value is CliToolMode {
  return typeof value === 'string' && (CLI_TOOL_MODES as readonly string[]).includes(value);
}

/** What the user chose for one tool, stored in the settings. Every field is optional: absent means the default. */
export interface CliToolSetting {
  mode?: CliToolMode;
  /** The kubeconfig context or AWS profile sessions use by default (GitHub: the account). Never a secret. */
  selected?: string | null;
  /**
   * The identities sessions may use: GitHub accounts (a session may `gh auth switch`), kubeconfig contexts and AWS
   * profiles (a session passes `--context` / `--profile`). Absent means every GitHub account, or only the default
   * context or profile; an empty list means the user unticked them all, so sessions may use none.
   */
  allowed?: string[];
}

/** One kubeconfig context, AWS profile or GitHub account the user can pick as the default. */
export interface CliToolIdentity {
  id: string;
  label: string;
  /** For example "SSO", "access keys", "role", or the cluster of a context. Never a credential. */
  detail?: string;
}

export interface CliToolInstallInfo {
  /** howlness can run the install itself (winget, Homebrew). */
  available: boolean;
  /** The package manager it would use, when there is one. */
  manager?: string;
  /** The command a person can run by hand when it is not available or it failed. */
  manual: string;
}

export interface CliToolStatus {
  id: string;
  name: string;
  description: string;
  mode: CliToolMode;
  defaultMode: CliToolMode;
  installed: boolean;
  path?: string;
  version?: string;
  /** Whether the tool can act as someone: 'ok' when it found credentials, 'none' when it did not, 'n/a' for git. */
  auth: 'ok' | 'none' | 'unknown' | 'n/a';
  /** One line for the card: "current context prod-eu", "2 profiles (SSO)", "logged in as octocat". */
  authSummary: string;
  identities: CliToolIdentity[];
  /** The identity sessions are told to use: the user's pick, else what the CLI itself currently uses. */
  selected: string | null;
  /**
   * The identities sessions may use, resolved: the stored list filtered to the ones that still exist, or every
   * identity when nothing was stored. Empty means the user unticked them all, so none may be used.
   */
  allowed: string[];
  /** What `selected` names for this tool: "context", "profile", "account". Empty for tools without one. */
  identityNoun: string;
  /** The tool's own documentation. */
  docs: string;
  install: CliToolInstallInfo;
}

export interface CliToolsState {
  tools: CliToolStatus[];
}

export interface CliToolInstallState {
  tool: string;
  state: 'idle' | 'running' | 'done' | 'error';
  /** The last lines the installer printed, oldest first. */
  log: string[];
  /** Set on `error`: what went wrong in plain words, and the manual command. */
  error?: string;
}
