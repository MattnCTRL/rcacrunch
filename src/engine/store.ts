// Storage. The engine only sees the Store interface; today it is a local SQLite file, and the
// same shape (one row per investigation: indexed columns plus the full document as JSON) maps
// directly onto a hosted Postgres table with a JSONB column when this moves online.

import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Investigation, InvestigationSummary } from './types.ts';

export interface Store {
  save(inv: Investigation): void;
  get(id: string): Investigation | undefined;
  list(): InvestigationSummary[];
  remove(id: string): void;
  /** Mark runs left "running" by a previous process as interrupted. */
  recover(): number;
}

export const DB_PATH = resolve(process.env.RCA_DB || 'data/rcacrunch.db');

export class SqliteStore implements Store {
  private db: DatabaseSync;

  constructor(path = DB_PATH) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS investigations (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        status TEXT NOT NULL,
        stage TEXT NOT NULL,
        statement TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        headline TEXT NOT NULL DEFAULT '',
        profile TEXT NOT NULL,
        domain TEXT NOT NULL DEFAULT '',
        doc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS investigations_created ON investigations (created_at DESC);
    `);
  }

  save(inv: Investigation): void {
    inv.updatedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO investigations (id, created_at, updated_at, status, stage, statement, title, headline, profile, domain, doc)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, status = excluded.status, stage = excluded.stage,
           title = excluded.title, headline = excluded.headline, domain = excluded.domain, doc = excluded.doc`,
      )
      .run(
        inv.id,
        inv.createdAt,
        inv.updatedAt,
        inv.status,
        inv.stage,
        inv.input.statement,
        inv.frame?.title ?? '',
        inv.synthesis?.headline ?? '',
        inv.input.profile,
        inv.frame?.domain ?? (inv.input.domain === 'auto' ? '' : inv.input.domain),
        JSON.stringify(inv),
      );
  }

  get(id: string): Investigation | undefined {
    const row = this.db.prepare('SELECT doc FROM investigations WHERE id = ?').get(id) as { doc: string } | undefined;
    return row ? (JSON.parse(row.doc) as Investigation) : undefined;
  }

  list(): InvestigationSummary[] {
    const rows = this.db
      .prepare('SELECT id, created_at, status, stage, statement, title, headline, profile, domain FROM investigations ORDER BY created_at DESC')
      .all() as any[];
    return rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      status: r.status,
      stage: r.stage,
      statement: r.statement,
      title: r.title,
      headline: r.headline,
      profile: r.profile,
      domain: r.domain,
    }));
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM investigations WHERE id = ?').run(id);
  }

  recover(): number {
    const rows = this.db.prepare(`SELECT id FROM investigations WHERE status IN ('running', 'queued')`).all() as { id: string }[];
    for (const { id } of rows) {
      const inv = this.get(id);
      if (!inv) continue;
      inv.status = 'interrupted';
      inv.error = 'The app stopped while this investigation was running. Findings up to that point are kept.';
      for (const n of Object.values(inv.nodes)) {
        if (n.status === 'researching' || n.status === 'judging') n.status = 'not_investigated';
        if (n.status === 'expanding') n.status = 'scored';
      }
      this.save(inv);
    }
    return rows.length;
  }
}
