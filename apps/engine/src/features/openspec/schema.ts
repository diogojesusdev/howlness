import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { OpenSpecArtifact, OpenSpecSchemaInfo } from '@howlness/protocol';

/** The artifacts of OpenSpec's own `spec-driven` schema (what `openspec init` uses). */
export const DEFAULT_SCHEMA = 'spec-driven';
export const DEFAULT_ARTIFACTS: OpenSpecArtifact[] = [
  { id: 'proposal', generates: 'proposal.md' },
  { id: 'specs', generates: 'specs/**/*.md' },
  { id: 'design', generates: 'design.md' },
  { id: 'tasks', generates: 'tasks.md' },
];

const MAX_YAML = 512 * 1024;

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function readYaml(file: string): unknown {
  const stat = fs.statSync(file);
  if (stat.size > MAX_YAML) throw new Error(`${path.basename(file)} is larger than 512 KB`);
  return parseYaml(fs.readFileSync(file, 'utf8'));
}

/** `schema` of `openspec/config.yaml`, or null when it is missing or unreadable. */
export function configSchemaName(root: string): string | null {
  try {
    const config = readYaml(path.join(root, 'openspec', 'config.yaml'));
    const name = isRecord(config) ? config.schema : null;
    return typeof name === 'string' && name.trim() ? name.trim() : null;
  } catch {
    return null;
  }
}

/** `id` of `.openspec-store/store.yaml`, or null when the folder is not a store. */
export function storeIdOf(root: string): string | null {
  try {
    const store = readYaml(path.join(root, '.openspec-store', 'store.yaml'));
    const id = isRecord(store) ? store.id : null;
    return typeof id === 'string' || typeof id === 'number' ? String(id).trim() || null : null;
  } catch {
    return null;
  }
}

/**
 * The ordered artifacts of a schema.yaml: `artifacts[]` (`id`, `generates`),
 * then the post-apply `verify` artifact when the schema declares one.
 */
export function parseSchemaArtifacts(doc: unknown): OpenSpecArtifact[] {
  if (!isRecord(doc)) throw new Error('schema.yaml is not a mapping');
  const list = doc.artifacts;
  if (!Array.isArray(list)) throw new Error('schema.yaml has no artifacts list');
  const artifacts: OpenSpecArtifact[] = [];
  for (const entry of list) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim()) continue;
    const id = entry.id.trim();
    const generates = typeof entry.generates === 'string' && entry.generates.trim() ? entry.generates.trim() : `${id}.md`;
    if (!artifacts.some((item) => item.id === id)) artifacts.push({ id, generates });
  }
  if (!artifacts.length) throw new Error('schema.yaml declares no artifacts');
  const verify = doc.verify;
  if (isRecord(verify) && typeof verify.generates === 'string' && verify.generates.trim() && !artifacts.some((item) => item.id === 'verify')) {
    artifacts.push({ id: 'verify', generates: verify.generates.trim() });
  }
  return artifacts;
}

/**
 * The workflow schema of an OpenSpec root. A custom schema lives in
 * `openspec/schemas/<name>/schema.yaml`; anything else (the default
 * `spec-driven`, a missing or broken file) falls back to the builtin artifacts.
 */
export function readSchema(root: string): OpenSpecSchemaInfo {
  const name = configSchemaName(root) ?? DEFAULT_SCHEMA;
  const builtin = (error: string | null): OpenSpecSchemaInfo => ({ name, artifacts: DEFAULT_ARTIFACTS.map((item) => ({ ...item })), source: 'builtin', error });
  if (!/^[\w.-]+$/.test(name)) return builtin(`Invalid schema name: ${name}`);
  const file = path.join(root, 'openspec', 'schemas', name, 'schema.yaml');
  if (!fs.existsSync(file)) {
    return builtin(name === DEFAULT_SCHEMA ? null : `openspec/schemas/${name}/schema.yaml not found; using the default artifacts`);
  }
  try {
    return { name, artifacts: parseSchemaArtifacts(readYaml(file)), source: 'custom', error: null };
  } catch (error) {
    return builtin(`openspec/schemas/${name}/schema.yaml could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
}
