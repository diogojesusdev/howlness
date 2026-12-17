import { describe, expect, it } from 'vitest';
import { filterGlossary, filterNotes, matchesFind } from './memoryFind';

const note = (text: string, by: 'agent' | 'user' = 'agent', kind?: string) => ({ id: text, text, by, kind });
const term = (name: string, meaning: string, aliases: string[] = [], by: 'agent' | 'user' = 'agent') => ({ term: name, meaning, aliases, by });

describe('the find over a memory list', () => {
  it('keeps everything for an empty or spaces-only query', () => {
    expect(matchesFind(['anything'], '')).toBe(true);
    expect(filterNotes([note('a'), note('b')], '   ')).toHaveLength(2);
    expect(filterGlossary([term('x', 'y')], '')).toHaveLength(1);
  });

  it('ignores case and matches a part of a word', () => {
    expect(filterNotes([note('Prefers tabs'), note('Uses spaces')], 'TAB').map((item) => item.id)).toEqual(['Prefers tabs']);
    expect(filterGlossary([term('PPP', 'Profile and Price Planning')], 'plan').map((item) => item.term)).toEqual(['PPP']);
  });

  it('needs every word of the query, in any of the fields', () => {
    const notes = [note('Runs the tests before every commit'), note('Runs the tests')];
    expect(filterNotes(notes, 'tests commit').map((item) => item.text)).toEqual(['Runs the tests before every commit']);
    expect(filterNotes(notes, 'tests deploy')).toEqual([]);
  });

  it('matches the kind a note is filed under and who wrote it, as the row says it', () => {
    const notes = [note('Short answers please', 'user', 'style'), note('Works on pricing', 'agent', 'background')];
    expect(filterNotes(notes, 'style').map((item) => item.text)).toEqual(['Short answers please']);
    expect(filterNotes(notes, 'you').map((item) => item.text)).toEqual(['Short answers please']);
    expect(filterNotes(notes, 'agent').map((item) => item.text)).toEqual(['Works on pricing']);
  });

  it('matches a glossary term by its name, its meaning or one of its aliases', () => {
    const entries = [term('RRP', 'Recommended retail price', ['list price']), term('EFP', 'Employee finance price')];
    expect(filterGlossary(entries, 'rrp').map((item) => item.term)).toEqual(['RRP']);
    expect(filterGlossary(entries, 'retail').map((item) => item.term)).toEqual(['RRP']);
    expect(filterGlossary(entries, 'list price').map((item) => item.term)).toEqual(['RRP']);
    expect(filterGlossary(entries, 'nothing here')).toEqual([]);
  });

  it('does not match a note on a field the row does not show', () => {
    expect(filterNotes([{ id: 'a', text: 'plain', by: 'agent' as const, priority: 'high' }], 'high')).toEqual([]);
  });
});
