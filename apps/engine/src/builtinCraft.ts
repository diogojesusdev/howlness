import assets from './bundled-craft-skills.json' with { type: 'json' };
import type { BuiltinSkill } from './builtin.js';
import { readFrontmatter, stringField } from './frontmatter.js';

function bundledSkill(name: keyof typeof assets): BuiltinSkill {
  const { 'SKILL.md': document, ...files } = assets[name];
  const { data, body } = readFrontmatter(document);
  const description = stringField(data, 'description');
  if (!description) throw new Error(`Bundled skill "${name}" is missing its description.`);
  return { name, description, content: body, files };
}

export const UI_UX_CRAFT_SKILL = bundledSkill('ui-ux-craft');
export const PR_TITLE_DESCRIPTION_SKILL: BuiltinSkill = {
  ...bundledSkill('pr-title-description-writing'),
  // Keep the existing Open PR stage and rewrite action's skill name.
  name: 'pr-description',
  optIn: true,
  defaultFor: 'openspec-store',
};
