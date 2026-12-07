/* --------------------------------------------------------------------------
   Shared full-text search grammar.

   The same bounded query vocabulary is used by both adapters and by the
   offline client fallback. Only letters, numbers and underscores reach FTS5:
   user punctuation is a separator, never query syntax. Every term is a prefix
   so a partially typed word already narrows the result set.
   -------------------------------------------------------------------------- */

export const SEARCH_QUERY_MAX_LENGTH = 200;
export const SEARCH_RESULT_LIMIT = 200;
export const SEARCH_SNIPPET_LENGTH = 140;
export const SEARCH_MAX_TERMS = 8;

/**
 * SQL predicate shared by both adapters. Binds four user ids in order:
 * room, DM (twice), Group, then text-channel membership.
 */
export const AUTHORIZED_SEARCH_SCOPE_SQL = `
  (
    (messages_fts.scope_type = 'room' AND EXISTS (
      SELECT 1 FROM room_members
      WHERE room_members.room_id = messages_fts.scope_id
        AND room_members.user_id = ?
    ))
    OR
    (messages_fts.scope_type = 'dm' AND EXISTS (
      SELECT 1 FROM dm_conversations
      WHERE dm_conversations.id = messages_fts.scope_id
        AND (dm_conversations.member_a = ? OR dm_conversations.member_b = ?)
    ))
    OR
    (messages_fts.scope_type = 'group' AND EXISTS (
      SELECT 1 FROM group_members
      WHERE group_members.group_id = messages_fts.scope_id
        AND group_members.user_id = ?
    ))
    OR
    (messages_fts.scope_type = 'channel' AND EXISTS (
      SELECT 1
      FROM channels
      JOIN server_members ON server_members.server_id = channels.server_id
      WHERE channels.id = messages_fts.scope_id
        AND channels.kind = 'text'
        AND server_members.user_id = ?
    ))
  )
`;

export function searchTerms(raw: string): string[] {
  const cleaned = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter(Boolean);
  return [...new Set(cleaned)].slice(0, SEARCH_MAX_TERMS);
}

/**
 * A quoted prefix expression per term, joined with AND. Quoting means FTS5
 * operators typed by a user are treated as text, and the caller still binds
 * the whole expression as one SQL parameter.
 */
export function ftsQueryFor(raw: string): string | null {
  const terms = searchTerms(raw);
  if (terms.length === 0) return null;
  return terms.map((term) => `"${term.replace(/"/g, '""')}"*`).join(' AND ');
}

/** Clamped request limit, shared so both adapters return the same maximum. */
export function searchLimit(value: string | null): number {
  const requested = Math.trunc(Number(value ?? 50));
  if (!Number.isFinite(requested)) return 50;
  return Math.min(SEARCH_RESULT_LIMIT, Math.max(1, requested));
}

/** Fallback snippet when a provider cannot use FTS5's snippet(). */
export function plainSnippet(body: string, raw: string): string {
  const text = body.replace(/\s+/g, ' ').trim();
  if (text.length <= SEARCH_SNIPPET_LENGTH) return text;
  const folded = text.toLowerCase();
  let index = -1;
  for (const term of searchTerms(raw)) {
    const found = folded.indexOf(term);
    if (found !== -1 && (index === -1 || found < index)) index = found;
  }
  const start = index > 42 ? index - 36 : 0;
  const end = Math.min(text.length, start + SEARCH_SNIPPET_LENGTH);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}
