import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { config } from './config.ts';

// Return BIGINT and NUMERIC as JS numbers; our values are far below 2^53.
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));
pg.types.setTypeParser(1082, (v) => v); // DATE stays 'YYYY-MM-DD'

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 8, idleTimeoutMillis: 30_000 });
pool.on('error', (e) => console.error('[db] idle client error', e.message));

export async function q<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await pool.query(sql, params as any[]);
  return r.rows as T[];
}

export async function one<T = any>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await q<T>(sql, params))[0];
}

export async function migrate(): Promise<void> {
  const sql = fs.readFileSync(path.resolve('src/schema.sql'), 'utf8');
  await pool.query(sql);
}

export async function kvGet<T>(k: string): Promise<T | undefined> {
  return (await one<{ v: T }>('SELECT v FROM pb_kv WHERE k=$1', [k]))?.v;
}

export async function kvSet(k: string, v: unknown): Promise<void> {
  await q('INSERT INTO pb_kv (k, v, updated_at) VALUES ($1,$2,now()) ON CONFLICT (k) DO UPDATE SET v=EXCLUDED.v, updated_at=now()', [k, JSON.stringify(v)]);
}
