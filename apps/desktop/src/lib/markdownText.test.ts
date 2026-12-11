import { describe, expect, it } from 'vitest';
import { markdownPreview } from './markdownText';

describe('markdownPreview', () => {
  it('drops inline code ticks, bold and links', () => {
    expect(markdownPreview('`getRows` flat-maps **every** [market](http://x) via `profileBaseService.searchProfiles(...)`'))
      .toBe('getRows flat-maps every market via profileBaseService.searchProfiles(...)');
  });
  it('keeps annotations and keys intact', () => {
    expect(markdownPreview('No `@CacheResult` and `quarkus.rest-client.read-timeout=60000`')).toBe('No @CacheResult and quarkus.rest-client.read-timeout=60000');
  });
  it('flattens fences, bullets and headings to one line', () => {
    expect(markdownPreview('## Why\n- first\n- second\n```java\nint a = 1;\n```')).toBe('Why first second int a = 1;');
  });
  it('leaves old plain text alone, including snake_case and stars in math', () => {
    expect(markdownPreview('my_var_name is 2 * 3 wrong')).toBe('my_var_name is 2 * 3 wrong');
  });
  it('truncates with an ellipsis', () => {
    const out = markdownPreview('word '.repeat(100), 20);
    expect(out.length).toBe(20);
    expect(out.endsWith('…')).toBe(true);
  });
});
