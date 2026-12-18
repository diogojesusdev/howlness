import { canonicalStageName, type CustomStage, type ShippedStageInfo } from '@howlness/protocol';
import { EXAMPLE_STAGES, LOCAL_ENV_STAGE, toStageDef } from './custom.js';
import { K8S_ENV_STAGE } from './feature-env.js';
import type { StageDef } from './stages.js';

/**
 * Stages that ship with howlness and run in every OpenSpec workspace unless the user turns them off (Phase 5.4):
 * MAI Workstation's SonarQube check, generalised (custom.ts `EXAMPLE_STAGES`), and Phase 5.2's Local env and K8s env
 * sessions. They are on by default and switched app-wide (`OpenSpecSettings.shippedStages`); an explicit `false` for a
 * stage turns it off there. SonarQube needs Docker and a local SonarQube container (`sonarqube-howlness` on
 * 127.0.0.1:9099); it never uses a remote server, never edits a tracked file and never echoes its token. The two env
 * stages start processes or reach a cluster, so they stay off when the user switched them off. A custom stage of the
 * same name (an edited copy) runs instead.
 * Code quality is a built-in check (stages.ts), so it is not listed here.
 */

export interface ShippedStage {
  stage: CustomStage;
  description: string;
  needs: string | null;
  defaultOn: boolean;
}

/** The only global setting these helpers read: the on/off switch by stage name. */
interface ShippedSwitches {
  shippedStages?: Record<string, boolean>;
}

const example = (name: string): CustomStage => {
  const found = EXAMPLE_STAGES.find((stage) => stage.name === name);
  if (!found) throw new Error(`No example stage named ${name}`);
  return found;
};

export const SHIPPED_STAGES: ShippedStage[] = [
  {
    stage: example('SonarQube'),
    description: 'Analyse the change\'s new code with a local SonarQube Community server in Docker (127.0.0.1:9099, default rules) and report the Quality Gate and new issues. '
      + 'Never a shared or remote server; changes no tracked file.',
    needs: 'Docker',
    defaultOn: true,
  },
  {
    stage: example(LOCAL_ENV_STAGE),
    description: 'Start the services the change touches on this machine, from its worktrees, and describe them in env.json and one Local env runbook per repo (runbooks/<repo>.local.md) in the change\'s env folder; '
      + 'the panel\'s Local env tab then starts, stops and links them. Changes no tracked file; secrets stay out of the repos.',
    needs: null,
    defaultOn: true,
  },
  {
    stage: example(K8S_ENV_STAGE),
    description: 'Find the change\'s feature-branch deployment in a Kubernetes cluster and record its services and ConfigMap links in env.json (shown read-only in the panel). '
      + 'Its sessions get the Kubernetes MCP server, destructive tools disabled; it reads the cluster unless you ask for one change.',
    needs: 'the Kubernetes MCP preset (Settings → MCP)',
    defaultOn: true,
  },
];

export const SHIPPED_STAGE_NAMES = SHIPPED_STAGES.map((item) => item.stage.name);

/**
 * The saved on/off choices, shipped names only (a hand-edited file must not break the panel). A choice saved under a
 * stage's old name (before it was renamed) counts for its current name; when both are present the current name wins.
 */
export function sanitizeShipped(raw: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const entries = Object.entries(raw as Record<string, unknown>);
  const saved = new Set(entries.map(([name]) => name));
  for (const [rawName, on] of entries) {
    const name = canonicalStageName(rawName);
    if (rawName !== name && saved.has(name)) continue;
    if (SHIPPED_STAGE_NAMES.includes(name) && typeof on === 'boolean') out[name] = on;
  }
  return out;
}

const enabled = (switches: Record<string, boolean> | undefined, item: ShippedStage) => switches?.[item.stage.name] ?? item.defaultOn;
const replacedBy = (customNames: Iterable<string>) => {
  const names = new Set([...customNames].map((name) => name.toLowerCase()));
  return (item: ShippedStage) => names.has(item.stage.name.toLowerCase());
};

/** The shipped stages this folder runs: on (by default, or turned on) and not replaced by a custom stage of the same name. */
export function shippedStageDefs(settings: ShippedSwitches, customNames: Iterable<string>): StageDef[] {
  const replaced = replacedBy(customNames);
  // Saved switches are read through sanitizeShipped, so a choice saved under a stage's old name counts for its current name.
  const switches = sanitizeShipped(settings.shippedStages);
  return SHIPPED_STAGES.filter((item) => enabled(switches, item) && !replaced(item)).map((item) => {
    const { custom: _custom, ...def } = toStageDef(item.stage, 'global');
    return def;
  });
}

/** Every shipped stage with its state in this folder, for the panel and the settings. */
export function shippedInfos(settings: ShippedSwitches, customNames: Iterable<string>): ShippedStageInfo[] {
  const replaced = replacedBy(customNames);
  const switches = sanitizeShipped(settings.shippedStages);
  return SHIPPED_STAGES.map((item) => ({
    name: item.stage.name,
    step: item.stage.step,
    icon: item.stage.icon ?? null,
    check: item.stage.check === true,
    description: item.description,
    needs: item.needs,
    defaultOn: item.defaultOn,
    enabled: enabled(switches, item),
    replaced: replaced(item),
  }));
}
