import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { makeTx, type Db, type SqlValue } from './types.ts';

/** SQLite through Node's built-in driver. Used by the test suite (and a Node deployment would use it). */
export function openNodeSqlite(path = ':memory:'): Db {
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA foreign_keys = ON');
  const exec = (sql: string) => raw.exec(sql);
  const norm = (p: SqlValue[]) => p as SQLInputValue[];
  return {
    exec,
    all: <T>(sql: string, ...params: SqlValue[]) => raw.prepare(sql).all(...norm(params)) as T[],
    one: <T>(sql: string, ...params: SqlValue[]) => raw.prepare(sql).get(...norm(params)) as T | undefined,
    run(sql, ...params) {
      const r = raw.prepare(sql).run(...norm(params));
      return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
    },
    tx: makeTx(exec),
    export() {
      throw new Error('The Node driver keeps its file on disk; there are no bytes to export.');
    },
    close: () => raw.close(),
  };
}
