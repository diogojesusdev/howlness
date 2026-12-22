import { describe, expect, it } from 'vitest';
import { inFileManager, keyHint, onMac } from './platform';

describe('what a Mac reads', () => {
  it('knows a Mac from its browser', () => {
    expect(onMac('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36')).toBe(true);
    expect(onMac('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(false);
    expect(onMac('Mozilla/5.0 (X11; Linux x86_64)')).toBe(false);
  });

  it('writes Command for the shortcuts, and leaves them alone elsewhere', () => {
    expect(keyHint('Save (Ctrl+S)', true)).toBe('Save (⌘S)');
    expect(keyHint('Ctrl 1–5', true)).toBe('⌘1–5');
    expect(keyHint('Drag to reorder · Alt+↑ / Alt+↓', true)).toBe('Drag to reorder · ⌥↑ / ⌥↓');
    expect(keyHint('Previous match (Shift+Enter)', true)).toBe('Previous match (⇧Enter)');
    expect(keyHint('Save (Ctrl+S)', false)).toBe('Save (Ctrl+S)');
  });

  it('names the file manager', () => {
    expect(inFileManager(true)).toBe('in Finder');
    expect(inFileManager(false)).toBe('in the file explorer');
  });
});
