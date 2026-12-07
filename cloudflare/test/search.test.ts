import { describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { searchMessages } from '../src/db';

/* --------------------------------------------------------------------------
   Cloudflare provider search contract.

   The D1 query is executed against a D1-shaped adapter over bun:sqlite using
   the exact migration files that `wrangler d1 migrations apply` runs. That
   catches SQL, trigger, FTS5 and permission mistakes before deployment. The
   local Wrangler D1 smoke run is separate because Miniflare and D1 still have
   platform-specific behaviour this in-process harness cannot reproduce.
   -------------------------------------------------------------------------- */

type Row = Record<string, unknown>;

class BoundStatement {
  constructor(
    private readonly db: Database,
    private readonly sql: string,
    private readonly args: unknown[] = [],
  ) {}

  bind(...args: unknown[]): BoundStatement {
    return new BoundStatement(this.db, this.sql, args);
  }

  all<T>(): Promise<{ results: T[] }> {
    return Promise.resolve({ results: this.db.query(this.sql).all(...(this.args as never[])) as T[] });
  }

  first<T>(): Promise<T | null> {
    return Promise.resolve(
      (this.db.query(this.sql).get(...(this.args as never[])) as T | null) ?? null,
    );
  }

  run(): Promise<{ success: true }> {
    this.db.query(this.sql).run(...(this.args as never[]));
    return Promise.resolve({ success: true });
  }
}

class FakeD1 {
  constructor(readonly db: Database) {}

  prepare(sql: string): BoundStatement {
    return new BoundStatement(this.db, sql);
  }
}

function migrations(db: Database): void {
  for (const name of [
    '0001_init.sql',
    '0002_turn_usage_source.sql',
    '0003_turn_usage_measured_at.sql',
    '0004_servers.sql',
    '0005_groups.sql',
    '0006_search.sql',
  ]) {
    db.exec(readFileSync(join(import.meta.dir, '..', 'migrations', name), 'utf8'));
  }
}

function seed(db: Database): void {
  const now = Date.now();
  db.query(
    'INSERT INTO users (id, username, display_name, avatar_color, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('u1', 'owner', 'Rohan Vale', '#abc', 'hash', now);
  db.query(
    'INSERT INTO users (id, username, display_name, avatar_color, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('u2', 'peer', 'Sana', '#def', 'hash', now);
  db.query(
    `INSERT INTO rooms (id, name, kind, game_title, invite_code, owner_id, created_at, last_active_at)
     VALUES ('r1', 'Night Raid', 'game', null, 'ABC1234', 'u1', ?, ?)`,
  ).run(now, now);
  db.query(
    "INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES ('r1', 'u1', 'host', ?)",
  ).run(now);
  db.query(
    "INSERT INTO dm_conversations (id, member_a, member_b, created_at) VALUES ('dm1', 'u1', 'u2', ?)",
  ).run(now);
  db.query(
    `INSERT INTO servers (id, name, owner_id, invite_code, created_at, updated_at)
     VALUES ('s1', 'Drift HQ', 'u1', 'SRV1234', ?, ?)`,
  ).run(now, now);
  db.query(
    "INSERT INTO server_members (server_id, user_id, role, joined_at) VALUES ('s1', 'u1', 'owner', ?)",
  ).run(now);
  db.query(
    `INSERT INTO channels (id, server_id, name, kind, position, created_at)
     VALUES ('c1', 's1', 'general', 'text', 0, ?)`,
  ).run(now);
  db.query(
    `INSERT INTO groups (id, name, owner_id, created_at, updated_at)
     VALUES ('g1', 'Saturday Crew', 'u1', ?, ?)`,
  ).run(now, now);
  db.query(
    "INSERT INTO group_members (group_id, user_id, joined_at) VALUES ('g1', 'u1', ?)",
  ).run(now);
  db.query(
    `INSERT INTO messages (id, scope_type, scope_id, author_id, body, created_at)
     VALUES ('m-room', 'room', 'r1', 'u1', 'Room launch is at nine', 1),
            ('m-dm', 'dm', 'dm1', 'u2', 'DM launch is at ten', 2),
            ('m-channel', 'channel', 'c1', 'u1', 'Channel launch checklist', 3),
            ('m-group', 'group', 'g1', 'u2', 'Group launch codes', 4)`,
  ).run();
}

describe('Cloudflare D1 search migration and query', () => {
  it('backfills all four conversation types and returns snippets', async () => {
    const db = new Database(':memory:');
    try {
      migrations(db);
      seed(db);
      const result = await searchMessages(new FakeD1(db) as unknown as D1Database, 'u1', 'launch', 200);
      expect(result.engine).toBe('fts5');
      expect(result.hits).toHaveLength(4);
      expect(new Set(result.hits.map((hit) => hit.message.scopeType))).toEqual(
        new Set(['room', 'dm', 'channel', 'group']),
      );
      expect(result.hits.every((hit) => hit.snippet.toLowerCase().includes('launch'))).toBe(true);
    } finally {
      db.close();
    }
  });

  it('enforces current membership in SQL and follows update/delete triggers', async () => {
    const db = new Database(':memory:');
    try {
      migrations(db);
      seed(db);
      db.query("DELETE FROM group_members WHERE group_id = 'g1'").run();
      db.query("DELETE FROM server_members WHERE server_id = 's1'").run();
      const limited = await searchMessages(
        new FakeD1(db) as unknown as D1Database,
        'u1',
        'launch',
        200,
      );
      expect(new Set(limited.hits.map((hit) => hit.message.scopeType))).toEqual(
        new Set(['room', 'dm']),
      );

      const outsider = await searchMessages(
        new FakeD1(db) as unknown as D1Database,
        'u2',
        'launch',
        200,
      );
      expect(new Set(outsider.hits.map((hit) => hit.message.scopeType))).toEqual(new Set(['dm']));

      db.query("UPDATE messages SET body = 'Room landing is at nine' WHERE id = 'm-room'").run();
      expect(
        (await searchMessages(new FakeD1(db) as unknown as D1Database, 'u1', 'launch', 200)).hits,
      ).toHaveLength(1);
      expect(
        (await searchMessages(new FakeD1(db) as unknown as D1Database, 'u1', 'landing', 200)).hits,
      ).toHaveLength(1);

      db.query("DELETE FROM messages WHERE id = 'm-dm'").run();
      expect(
        (await searchMessages(new FakeD1(db) as unknown as D1Database, 'u2', 'launch', 200)).hits,
      ).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it('rolls the index down and rebuilds it without touching messages', async () => {
    const db = new Database(':memory:');
    try {
      migrations(db);
      seed(db);
      db.exec(readFileSync(join(import.meta.dir, '..', 'rollbacks', '0006_search.down.sql'), 'utf8'));
      expect(
        db.query("SELECT name FROM sqlite_master WHERE name = 'messages_fts'").get(),
      ).toBeNull();
      expect((db.query('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(4);
      db.exec(readFileSync(join(import.meta.dir, '..', 'migrations', '0006_search.sql'), 'utf8'));
      const rebuilt = await searchMessages(
        new FakeD1(db) as unknown as D1Database,
        'u1',
        'launch',
        200,
      );
      expect(rebuilt.hits).toHaveLength(4);
    } finally {
      db.close();
    }
  });
});
