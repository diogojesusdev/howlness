import { parse as parseYaml } from 'yaml';
import type { WorkflowInput } from '@howlness/protocol';

const TYPES = new Set(['string', 'choice', 'boolean', 'environment', 'number']);

const isMap = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** The trigger map of a workflow's `on:` (YAML 1.1 parsers may read `on` as the boolean `true`). */
const triggersOf = (doc: Record<string, unknown>): unknown => ('on' in doc ? doc.on : Object.entries(doc).find(([key]) => key === String(true))?.[1]);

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
