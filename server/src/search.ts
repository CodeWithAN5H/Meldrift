import type { Database } from 'bun:sqlite';
import type { MessageScope, MessageSearchHitView } from '../../shared/protocol';
import { AUTHORIZED_SEARCH_SCOPE_SQL, ftsQueryFor } from '../../shared/search';

/* --------------------------------------------------------------------------
   Persistent search over the Bun service's SQLite file.

   messages_fts is a normal FTS5 table (not external-content) so a snippet and
   a BM25 rank can be returned without a second lookup. Triggers keep it in
   lockstep with messages and display-name changes. The permission predicate is
   part of the SQL, so a hit that the signed-in account cannot currently read is
   never loaded into the process, let alone returned to the client.
   -------------------------------------------------------------------------- */

interface SearchRow {
  message_id: string;
  scope_type: string;
  scope_id: string;
  author_id: string;
  author_name: string;
  avatar_color: string;
  body: string;
  created_at: number;
  rank: number;
  snippet: string;
}

export function searchMessages(
  db: Database,
  userId: string,
  raw: string,
  limit: number,
): MessageSearchHitView[] {
  const match = ftsQueryFor(raw);
  if (!match) return [];

  const rows = db
    .query(
      `SELECT messages_fts.message_id, messages_fts.scope_type, messages_fts.scope_id,
              messages_fts.author_id, users.display_name AS author_name,
              users.avatar_color, messages_fts.body, messages_fts.created_at,
              bm25(messages_fts) AS rank,
              snippet(messages_fts, 5, '', '', '…', 18) AS snippet
       FROM messages_fts
       JOIN users ON users.id = messages_fts.author_id
       WHERE messages_fts MATCH ?
         AND ${AUTHORIZED_SEARCH_SCOPE_SQL}
       ORDER BY rank ASC, messages_fts.created_at DESC
       LIMIT ?`,
    )
    .all(match, userId, userId, userId, userId, userId, limit) as SearchRow[];

  return rows.map((row) => ({
    message: {
      id: row.message_id,
      scopeType: row.scope_type as MessageScope,
      scopeId: row.scope_id,
      authorId: row.author_id,
      authorName: row.author_name,
      authorAvatarColor: row.avatar_color,
      body: row.body,
      createdAt: row.created_at,
    },
    snippet: row.snippet || row.body.slice(0, 140),
    rank: row.rank,
  }));
}
