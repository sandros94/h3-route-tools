import { DurableObject } from "cloudflare:workers";

import { app } from "./app.ts";
import type { Bookmark, BookmarkFilter, BookmarkPatch, NewBookmark } from "./app.ts";

/** The bookmarks, stored in the SQLite database of the Durable Object. */
export class Bookmarks extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS bookmarks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        tags TEXT NOT NULL,
        createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      )
    `);
  }

  list({ tag, q, limit }: BookmarkFilter): Bookmark[] {
    return this.ctx.storage.sql
      .exec<BookmarkRow>(
        `SELECT * FROM bookmarks
         WHERE (?1 IS NULL OR EXISTS (SELECT 1 FROM json_each(tags) WHERE value = ?1))
           AND (?2 IS NULL OR url LIKE '%' || ?2 || '%' OR title LIKE '%' || ?2 || '%')
         ORDER BY id DESC LIMIT ?3`,
        tag ?? null,
        q ?? null,
        limit,
      )
      .toArray()
      .map(toBookmark);
  }

  get(id: number): Bookmark | undefined {
    const [row] = this.ctx.storage.sql
      .exec<BookmarkRow>("SELECT * FROM bookmarks WHERE id = ?", id)
      .toArray();

    return row && toBookmark(row);
  }

  /** Stores a bookmark, or answers `undefined` when its URL is already bookmarked. */
  add({ url, title, tags }: NewBookmark): Bookmark | undefined {
    const [row] = this.ctx.storage.sql
      .exec<BookmarkRow>(
        `INSERT INTO bookmarks (url, title, tags) VALUES (?, ?, ?)
         ON CONFLICT (url) DO NOTHING RETURNING *`,
        url,
        title,
        JSON.stringify(tags),
      )
      .toArray();

    return row && toBookmark(row);
  }

  update(id: number, { title, tags }: BookmarkPatch): Bookmark | undefined {
    const [row] = this.ctx.storage.sql
      .exec<BookmarkRow>(
        `UPDATE bookmarks SET title = coalesce(?, title), tags = coalesce(?, tags)
         WHERE id = ? RETURNING *`,
        title ?? null,
        tags ? JSON.stringify(tags) : null,
        id,
      )
      .toArray();

    return row && toBookmark(row);
  }

  remove(id: number): boolean {
    return this.ctx.storage.sql.exec("DELETE FROM bookmarks WHERE id = ?", id).rowsWritten > 0;
  }
}

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;

// #region internal

interface BookmarkRow extends Record<string, SqlStorageValue> {
  id: number;
  url: string;
  title: string;
  tags: string;
  createdAt: string;
}

function toBookmark({ tags, ...row }: BookmarkRow): Bookmark {
  return { ...row, tags: JSON.parse(tags) as string[] };
}

// #endregion
