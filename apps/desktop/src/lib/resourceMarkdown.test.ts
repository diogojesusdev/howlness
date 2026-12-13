import { describe, expect, it } from 'vitest';
import { resourceQuery, withFrontmatterBlock } from './resourceMarkdown';

describe('resource view helpers', () => {
  it('turns frontmatter into a yaml block and keeps the body', () => {
    const out = withFrontmatterBlock('---\nname: a\ndescription: b\n---\n\n# Body\n');
    expect(out.startsWith('```yaml\nname: a\ndescription: b\n```')).toBe(true);
    expect(out).toContain('# Body');
  });

  it('leaves a document without frontmatter alone', () => {
    expect(withFrontmatterBlock('# Just text')).toBe('# Just text');
  });

  it('builds the query by name and folder only', () => {
    expect(resourceQuery({ kind: 'skill', name: 'a b', cwd: 'C:/x', scopeId: 's1' })).toBe('kind=skill&name=a+b&cwd=C%3A%2Fx&scopeId=s1');
  });
});
