import { describe, expect, it, vi } from 'vitest';

vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));

import { imageRefOf, renderMarkdown } from './markdown';

const images = { key: 'test', url: (ref: { kind: string; id?: string; path?: string }) => `u:${ref.kind}:${ref.id ?? ref.path}` };

describe('images in markdown', () => {
  it('loads screenshots, artifacts and local files', () => {
    expect(imageRefOf('howlness:image/att_1')).toEqual({ kind: 'attachment', id: 'att_1' });
    expect(imageRefOf('howlness:artifact/art_2')).toEqual({ kind: 'artifact', id: 'art_2' });
    expect(imageRefOf('C:/shots/a%20b.png')).toEqual({ kind: 'path', path: 'C:/shots/a b.png' });
    expect(renderMarkdown('![Before](docs/a.png)', { images })).toContain('<img class="hl-img" src="u:path:docs/a.png" alt="Before">');
  });

  it('keeps the words of a picture it cannot load', () => {
    expect(imageRefOf('//host/share/a.png')).toBeNull();
    expect(imageRefOf('javascript:alert(1)')).toBeNull();
    const web = renderMarkdown('![Logo](https://example.com/logo.png)', { images });
    expect(web).not.toContain('<img');
    expect(web).toContain('>Logo</a>');
  });
});
