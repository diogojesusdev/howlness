import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { DeployWorkflow, WorkflowInput } from '@howlness/protocol';

const TYPES = new Set(['string', 'choice', 'boolean', 'environment', 'number']);

const isMap = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** The trigger map of a workflow's `on:` (YAML 1.1 parsers may read `on` as the boolean `true`). */
const triggersOf = (doc: Record<string, unknown>): unknown => ('on' in doc ? doc.on : Object.entries(doc).find(([key]) => key === String(true))?.[1]);

/** The `name:` a workflow file gives itself, or null when it names none (or is not YAML). */
export function parseWorkflowName(text: string): string | null {
  let doc: unknown;
  try { doc = parseYaml(text); } catch { return null; }
  if (!isMap(doc)) return null;
  return typeof doc.name === 'string' && doc.name.trim() ? doc.name.trim() : null;
}

/**
 * The workflows a checkout's `.github/workflows` can dispatch by hand, read straight from the files. A change's
 * checkout is on the branch the dispatch runs on, so its YAML is the fastest and most current source there is: no gh
 * calls at all. Returns null when the checkout has no readable `.github/workflows` folder, so the caller can fall back
 * to the GitHub API. A file edited or added locally but not pushed yet is listed here all the same (GitHub refuses the
 * dispatch with its own error), and a workflow disabled on GitHub is listed too (its disabled state is only known to
 * the API).
 */
export function localDispatchableWorkflows(checkout: string | null | undefined): DeployWorkflow[] | null {
  if (!checkout) return null;
  const dir = path.join(checkout, '.github', 'workflows');
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter((name) => /\.ya?ml$/i.test(name));
  } catch {
    return null;
  }
  const out: DeployWorkflow[] = [];
  for (const file of files.sort((a, b) => a.localeCompare(b))) {
    let text: string;
    try {
      text = fs.readFileSync(path.join(dir, file), 'utf8');
    } catch {
      continue;
    }
    const inputs = parseWorkflowDispatch(text);
    if (!inputs) continue;
    out.push({ id: 0, name: parseWorkflowName(text) ?? file.replace(/\.ya?ml$/i, ''), path: `.github/workflows/${file}`, inputs });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
}

/**
 * The inputs of a workflow's `workflow_dispatch` trigger, read from its YAML: null when the workflow cannot be
 * dispatched by hand (`on:` does not name `workflow_dispatch`). `on:` may be a bare name, a list of names, or a map
 * whose `workflow_dispatch` is empty or carries `inputs`. Each input's type, `required`, `default`, `options` (for
 * `choice`) and `description` are kept as GitHub's Run workflow form shows them; an unknown type reads as `string`.
 */
export function parseWorkflowDispatch(text: string): WorkflowInput[] | null {
  let doc: unknown;
  try { doc = parseYaml(text); } catch { return null; }
  if (!isMap(doc)) return null;
  const on = triggersOf(doc);
  if (Array.isArray(on)) return on.includes('workflow_dispatch') ? [] : null;
  if (typeof on === 'string') return on === 'workflow_dispatch' ? [] : null;
  if (!isMap(on) || !('workflow_dispatch' in on)) return null;
  const dispatch = on.workflow_dispatch;
  const inputs = isMap(dispatch) && isMap(dispatch.inputs) ? dispatch.inputs : {};
  return Object.entries(inputs).map(([name, raw]): WorkflowInput => {
    const spec = isMap(raw) ? raw : {};
    const type = typeof spec.type === 'string' && TYPES.has(spec.type) ? spec.type as WorkflowInput['type'] : 'string';
    const def = spec.default === undefined || spec.default === null ? null : String(spec.default);
    const options = type === 'choice' && Array.isArray(spec.options) ? spec.options.map((option) => String(option)) : [];
    return {
      name,
      type,
      required: spec.required === true,
      default: def,
      options,
      description: typeof spec.description === 'string' ? spec.description : null,
    };
  });
}
