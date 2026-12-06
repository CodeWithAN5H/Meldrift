import type { Message, MessageScope } from '@/lib/model';

/* --------------------------------------------------------------------------
   M5a in-memory message index.

   The index lives for this session only. It never writes to storage and never
   decides access by itself: callers pass the scopes the signed-in user can
   currently read, and every query re-checks that set. A scope that disappears
   (a left server, a removed friend, a deleted room) is refused even if one of
   its messages is still sitting in memory.
   -------------------------------------------------------------------------- */

/** The most a single conversation can contribute to the session index. */
export const SEARCH_SCOPE_LIMIT = 500;
/** The hard memory bound across every indexed conversation. */
export const SEARCH_TOTAL_LIMIT = 10_000;
/** Returned rows are capped so a broad query cannot render an unbounded list. */
export const SEARCH_RESULT_LIMIT = 200;
export const SEARCH_SNIPPET_LENGTH = 140;
/** How many authorized conversations the background warm-up visits. */
export const SEARCH_WARM_SCOPE_LIMIT = 120;

export interface SearchHit {
  message: Message;
  snippet: string;
  score: number;
}

export interface SearchIndexStats {
  messages: number;
  scopes: number;
}

export type SearchDestination =
  | { kind: 'messages'; friendId: string }
  | { kind: 'messages'; groupId: string }
  | { kind: 'server'; serverId: string; channelId: string }
  | { kind: 'room'; roomId: string };

export function searchScopeKey(scopeType: MessageScope, scopeId: string): string {
  return `${scopeType}:${scopeId}`;
}

function fold(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function queryTokens(raw: string): string[] {
  return [...new Set(fold(raw).split(/\s+/).filter(Boolean))].slice(0, 8);
}

function compact(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function snippetOf(body: string, tokens: string[]): string {
  const text = compact(body);
  if (text.length <= SEARCH_SNIPPET_LENGTH) return text;
  const folded = fold(text);
  let index = -1;
  for (const token of tokens) {
    const found = folded.indexOf(token);
    if (found !== -1 && (index === -1 || found < index)) index = found;
  }
  const start = index > 48 ? index - 42 : 0;
  const end = Math.min(text.length, start + SEARCH_SNIPPET_LENGTH);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

interface Entry {
  message: Message;
  body: string;
  author: string;
}

class MessageSearchIndex {
  private entries = new Map<string, Entry>();
  private scopes = new Map<string, Set<string>>();
  private listeners = new Set<() => void>();
  private revision = 0;

  stats(): SearchIndexStats {
    return { messages: this.entries.size, scopes: this.scopes.size };
  }

  getVersion = (): number => this.revision;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Rebuilds from a complete workspace snapshot, e.g. local bootstrap. */
  replaceAll(messages: Iterable<Message>, allowed: ReadonlySet<string>): void {
    this.entries.clear();
    this.scopes.clear();
    this.sync(messages, allowed);
  }

  /** Adds or refreshes messages without touching other indexed scopes. */
  sync(messages: Iterable<Message>, allowed: ReadonlySet<string>): void {
    let changed = false;
    for (const message of messages) {
      const scope = searchScopeKey(message.scopeType, message.scopeId);
      if (!allowed.has(scope)) continue;
      if (this.add(message)) changed = true;
    }
    if (changed) this.changed();
  }

  /**
   * Adds one conversation's latest page. Re-syncing the same page is idempotent,
   * and a disallowed scope is removed instead of being indexed.
   */
  syncScope(
    scopeType: MessageScope,
    scopeId: string,
    messages: Iterable<Message>,
    allowed: ReadonlySet<string>,
  ): void {
    const scope = searchScopeKey(scopeType, scopeId);
    if (!allowed.has(scope)) {
      this.removeScope(scopeType, scopeId);
      return;
    }
    let changed = false;
    for (const message of messages) {
      if (message.scopeType !== scopeType || message.scopeId !== scopeId) continue;
      if (this.add(message)) changed = true;
    }
    if (changed) this.changed();
  }

  removeMessage(messageId: string): void {
    const entry = this.entries.get(messageId);
    if (!entry) return;
    this.entries.delete(messageId);
    this.scopes
      .get(searchScopeKey(entry.message.scopeType, entry.message.scopeId))
      ?.delete(messageId);
    this.pruneEmptyScopes();
    this.changed();
  }

  removeScope(scopeType: MessageScope, scopeId: string): void {
    const key = searchScopeKey(scopeType, scopeId);
    const ids = this.scopes.get(key);
    if (!ids) return;
    for (const id of ids) this.entries.delete(id);
    this.scopes.delete(key);
    this.changed();
  }

  /** Drops every message whose conversation is no longer authorized. */
  retainScopes(allowed: ReadonlySet<string>): void {
    let changed = false;
    for (const key of [...this.scopes.keys()]) {
      if (allowed.has(key)) continue;
      const ids = this.scopes.get(key);
      if (ids) for (const id of ids) this.entries.delete(id);
      this.scopes.delete(key);
      changed = true;
    }
    if (changed) this.changed();
  }

  clear(): void {
    if (this.entries.size === 0 && this.scopes.size === 0) return;
    this.entries.clear();
    this.scopes.clear();
    this.changed();
  }

  query(
    raw: string,
    allowed: ReadonlySet<string>,
    limit = SEARCH_RESULT_LIMIT,
  ): SearchHit[] {
    const tokens = queryTokens(raw);
    if (tokens.length === 0) return [];
    const phrase = fold(compact(raw));
    const hits: SearchHit[] = [];

    for (const entry of this.entries.values()) {
      const { message, body, author } = entry;
      if (!allowed.has(searchScopeKey(message.scopeType, message.scopeId))) continue;

      const matched = new Set<string>();
      let score = 0;
      for (const token of tokens) {
        if (body.includes(token)) {
          matched.add(token);
          score += body.startsWith(token) || body.includes(` ${token}`) ? 24 : 12;
        }
        if (author.includes(token)) {
          matched.add(token);
          score += 6;
        }
      }
      if (matched.size !== tokens.length) continue;
      if (body === phrase) score += 120;
      else if (body.includes(phrase)) score += 60;
      if (author.includes(phrase)) score += 20;

      hits.push({ message, snippet: snippetOf(message.body, tokens), score });
    }

    return hits
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.message.createdAt - a.message.createdAt ||
          a.message.id.localeCompare(b.message.id),
      )
      .slice(0, Math.max(1, Math.min(limit, SEARCH_RESULT_LIMIT)));
  }

  private add(message: Message): boolean {
    const body = fold(message.body);
    const author = fold(message.authorName);
    const existing = this.entries.get(message.id);
    if (
      existing &&
      existing.message.scopeType === message.scopeType &&
      existing.message.scopeId === message.scopeId &&
      existing.body === body &&
      existing.author === author
    ) {
      return false;
    }

    if (existing) {
      this.scopes
        .get(searchScopeKey(existing.message.scopeType, existing.message.scopeId))
        ?.delete(message.id);
    }

    this.entries.set(message.id, { message, body, author });
    const key = searchScopeKey(message.scopeType, message.scopeId);
    let ids = this.scopes.get(key);
    if (!ids) {
      ids = new Set();
      this.scopes.set(key, ids);
    }
    ids.add(message.id);
    this.trimScope(key, ids);
    this.trimTotal();
    return true;
  }

  private trimScope(key: string, ids: Set<string>): void {
    if (ids.size <= SEARCH_SCOPE_LIMIT) return;
    const oldest = [...ids]
      .map((id) => this.entries.get(id))
      .filter((entry): entry is Entry => Boolean(entry))
      .sort((a, b) => a.message.createdAt - b.message.createdAt)
      .slice(0, ids.size - SEARCH_SCOPE_LIMIT);
    for (const entry of oldest) this.entries.delete(entry.message.id);
    const trimmed = new Set([...ids].filter((id) => this.entries.has(id)));
    this.scopes.set(key, trimmed);
  }

  private trimTotal(): void {
    if (this.entries.size <= SEARCH_TOTAL_LIMIT) return;
    const overflow = this.entries.size - SEARCH_TOTAL_LIMIT;
    const oldest = [...this.entries.values()]
      .sort((a, b) => a.message.createdAt - b.message.createdAt)
      .slice(0, overflow);
    for (const entry of oldest) {
      this.entries.delete(entry.message.id);
      this.scopes
        .get(searchScopeKey(entry.message.scopeType, entry.message.scopeId))
        ?.delete(entry.message.id);
    }
    this.pruneEmptyScopes();
  }

  private pruneEmptyScopes(): void {
    for (const [key, ids] of this.scopes) {
      if (ids.size === 0) this.scopes.delete(key);
    }
  }

  private changed(): void {
    this.revision += 1;
    for (const listener of this.listeners) listener();
  }
}

export const messageSearch = new MessageSearchIndex();

/** Where a message result should take the workspace, when its scope still exists. */
export function destinationForScope(
  scopeType: MessageScope,
  scopeId: string,
  servers: ReadonlyArray<{
    id: string;
    channels: ReadonlyArray<{ id: string; kind: 'text' | 'voice' }>;
  }>,
): SearchDestination | null {
  switch (scopeType) {
    case 'dm':
      return { kind: 'messages', friendId: scopeId };
    case 'group':
      return { kind: 'messages', groupId: scopeId };
    case 'room':
      return { kind: 'room', roomId: scopeId };
    case 'channel': {
      const server = servers.find((item) =>
        item.channels.some((channel) => channel.id === scopeId && channel.kind === 'text'),
      );
      return server
        ? { kind: 'server', serverId: server.id, channelId: scopeId }
        : null;
    }
  }
}
