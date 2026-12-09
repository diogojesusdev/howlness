import { describe, expect, it } from 'vitest';
import { imageBlocks, imageExtension, MAX_TOOL_IMAGES } from '../src/tool-images.js';

const PNG = 'iVBORw0KGgo=';

describe('images in tool results', () => {
  it('reads PI and MCP image blocks, next to text', () => {
    expect(imageBlocks([
      { type: 'text', text: 'Screenshot of the app' },
      { type: 'image', data: PNG, mimeType: 'image/jpeg' },
    ])).toEqual([{ data: PNG, mimeType: 'image/jpeg' }]);
  });

  it('unwraps ACP content blocks (Copilot tool updates)', () => {
    expect(imageBlocks([
      { type: 'content', content: { type: 'text', text: 'captured' } },
      { type: 'content', content: { type: 'image', data: PNG, mimeType: 'image/png' } },
    ])).toEqual([{ data: PNG, mimeType: 'image/png' }]);
  });

  it('takes an MCP embedded resource only when it is an image blob', () => {
    expect(imageBlocks([
      { type: 'resource', resource: { uri: 'file:///a.png', mimeType: 'image/webp', blob: PNG } },
      { type: 'resource', resource: { uri: 'file:///a.pdf', mimeType: 'application/pdf', blob: PNG } },
      { type: 'resource', resource: { uri: 'file:///a.txt', mimeType: 'image/png', text: 'not bytes' } },
    ])).toEqual([{ data: PNG, mimeType: 'image/webp' }]);
  });

  it('finds the list inside a raw output object', () => {
    expect(imageBlocks({ content: [{ type: 'image', data: PNG, mimeType: 'image/gif' }] })).toEqual([{ data: PNG, mimeType: 'image/gif' }]);
  });

  it('falls back to PNG for a missing or wrong mime type, and skips empty data', () => {
    expect(imageBlocks([
      { type: 'image', data: PNG },
      { type: 'image', data: PNG, mimeType: 'text/html' },
      { type: 'image', data: '' },
    ])).toEqual([{ data: PNG, mimeType: 'image/png' }, { data: PNG, mimeType: 'image/png' }]);
  });

  it('never fetches a link and returns nothing for text', () => {
    expect(imageBlocks('see https://example.com/a.png')).toEqual([]);
    expect(imageBlocks([{ type: 'text', text: '![x](https://example.com/a.png)' }])).toEqual([]);
    expect(imageBlocks(null)).toEqual([]);
  });

  it('keeps at most six pictures per call', () => {
    const many = Array.from({ length: 10 }, () => ({ type: 'image', data: PNG, mimeType: 'image/png' }));
    expect(imageBlocks(many)).toHaveLength(MAX_TOOL_IMAGES);
  });

  it('names the file after the picture type', () => {
    expect(imageExtension('image/jpeg')).toBe('.jpg');
    expect(imageExtension('image/webp')).toBe('.webp');
    expect(imageExtension('image/png')).toBe('.png');
    expect(imageExtension('image/x-unknown')).toBe('.png');
  });
});
