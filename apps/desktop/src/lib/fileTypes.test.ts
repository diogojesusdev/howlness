import { describe, expect, it } from 'vitest';
import { fileKind, fileLanguage } from './fileTypes';

describe('fileTypes', () => {
  it('tells kinds apart', () => {
    expect(fileKind('src/App.java')).toBe('java');
    expect(fileKind('a/b/config.YML')).toBe('yaml');
    expect(fileKind('x/package.json')).toBe('json');
    expect(fileKind('README.md')).toBe('markdown');
    expect(fileKind('app.properties')).toBe('config');
    expect(fileKind('LICENSE')).toBe('other');
  });
  it('maps languages', () => {
    expect(fileLanguage('a.ts')).toBe('typescript');
    expect(fileLanguage('deploy.sh')).toBe('bash');
    expect(fileLanguage('Dockerfile')).toBe('dockerfile');
    expect(fileLanguage('notes.txt')).toBeNull();
  });
});
