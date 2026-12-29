import { describe, expect, it } from 'vitest';
import { applyTodoSql, type SqlTodoRows } from '../src/plan-sql.js';

const rows = (): SqlTodoRows => new Map();
const list = (map: SqlTodoRows) => [...map.entries()].map(([id, todo]) => [id, todo.content, todo.status]);

describe('mirroring the CLI todos table', () => {
  it('reads a multi-row insert, with the CLI statuses mapped to ours', () => {
    const map = rows();
    const changed = applyTodoSql(
      "INSERT INTO todos (id, title, description, status) VALUES ('a', 'Read the code', 'x', 'done'), ('b', 'It''s; tricky', 'y', 'blocked'), ('c', 'Ship', 'z', 'in_progress'), ('d', 'Later', 'w', 'weird')",
      map,
    );
    expect(changed).toBe(true);
    expect(list(map)).toEqual([
      ['a', 'Read the code', 'completed'],
      ['b', "It's; tricky", 'pending'],
      ['c', 'Ship', 'in_progress'],
      ['d', 'Later', 'pending'],
    ]);
  });

  it('inserts without a status as pending, and replaces a row by id', () => {
    const map = rows();
    applyTodoSql("INSERT INTO todos (id, title) VALUES ('a', 'One')", map);
    applyTodoSql("INSERT OR REPLACE INTO todos (id, title, status) VALUES ('a', 'One again', 'done')", map);
    expect(list(map)).toEqual([['a', 'One again', 'completed']]);
  });

  it('updates the status of one row or several', () => {
    const map = rows();
    applyTodoSql("INSERT INTO todos (id, title) VALUES ('a', 'A'), ('b', 'B'), ('c', 'C')", map);
    applyTodoSql("UPDATE todos SET status = 'done' WHERE id = 'a'", map);
    applyTodoSql("UPDATE todos SET status = 'in_progress', updated_at = CURRENT_TIMESTAMP WHERE id IN ('b', 'c')", map);
    expect(list(map).map((row) => row[2])).toEqual(['completed', 'in_progress', 'in_progress']);
  });

  it('deletes rows, all of them without a where', () => {
    const map = rows();
    applyTodoSql("INSERT INTO todos (id, title) VALUES ('a', 'A'), ('b', 'B')", map);
    applyTodoSql("DELETE FROM todos WHERE id = 'a'", map);
    expect(list(map)).toEqual([['b', 'B', 'pending']]);
    applyTodoSql('DELETE FROM todos', map);
    expect(map.size).toBe(0);
  });

  it('reads several statements in one call, ignoring a semicolon inside a string', () => {
    const map = rows();
    applyTodoSql("INSERT INTO todos (id, title) VALUES ('a', 'A; B'); UPDATE todos SET status = 'done' WHERE id = 'a';", map);
    expect(list(map)).toEqual([['a', 'A; B', 'completed']]);
  });

  it('ignores what it cannot read, and never throws or damages the rows it has', () => {
    const map = rows();
    applyTodoSql("INSERT INTO todos (id, title) VALUES ('a', 'A')", map);
    const before = list(map);
    for (const query of [
      'SELECT * FROM todos',
      "INSERT INTO todos (id, title) VALUES ('b', (SELECT 1))",
      "INSERT INTO todos (id) VALUES ('b')",
      "INSERT INTO todos (id, title) VALUES ('b', 'unterminated)",
      "UPDATE todos SET title = 'x' WHERE id = 'a'",
      "UPDATE todos SET status = 'done' WHERE title LIKE 'A%'",
      "INSERT INTO other (id, title) VALUES ('b', 'B')",
      '',
      'DROP TABLE todos',
    ]) {
      expect(() => applyTodoSql(query, map)).not.toThrow();
      expect(applyTodoSql(query, map)).toBe(false);
      expect(list(map)).toEqual(before);
    }
  });
});
