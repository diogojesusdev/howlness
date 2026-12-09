import { execFileSync } from 'node:child_process';
import { NODE_REQUIREMENT, atLeast, parseVersion, type NodeStatus } from './logic.js';

/** The Node the engine runs on: Electron's own (what installed builds use). */
export function bundledNodeStatus(): NodeStatus {
  return {
    found: true,
    path: process.execPath,
    version: `v${process.versions.node}`,
    requirement: NODE_REQUIREMENT,
    error: null,
  };
}

/** A developer-pinned Node (HOWLNESS_NODE): runs it once to read its version. */
export function inspectNode(command: string): NodeStatus {
  const minimum = parseVersion(NODE_REQUIREMENT)!;
  try {
    const version = execFileSync(command, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 }).trim();
    const parsed = parseVersion(version);
    if (!parsed) return failed(command, `could not read the version of ${command}`, version);
    if (!atLeast(parsed, minimum)) return failed(command, `${command} is older than ${NODE_REQUIREMENT}`, version);
    return { found: true, path: command, version, requirement: NODE_REQUIREMENT, error: null };
  } catch {
    return failed(command, `${command} is not a working node`, null);
  }
}

function failed(command: string, error: string, version: string | null): NodeStatus {
  return { found: false, path: command, version, requirement: NODE_REQUIREMENT, error };
}
