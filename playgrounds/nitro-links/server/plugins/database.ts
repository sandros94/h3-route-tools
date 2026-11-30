import { definePlugin } from "nitro";
import { useDatabase } from "nitro/database";

const NOW = /* sql */ `(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export default definePlugin(async () => {
  await useDatabase().exec(/* sql */ `
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      passwordHash TEXT NOT NULL,
      createdAt TEXT NOT NULL DEFAULT ${NOW}
    );
    CREATE TABLE IF NOT EXISTS links (
      id INTEGER PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      target TEXT NOT NULL,
      ownerId INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      createdAt TEXT NOT NULL DEFAULT ${NOW},
      updatedAt TEXT NOT NULL DEFAULT ${NOW}
    );
    CREATE TABLE IF NOT EXISTS clicks (
      id INTEGER PRIMARY KEY,
      linkId INTEGER NOT NULL REFERENCES links (id) ON DELETE CASCADE,
      at TEXT NOT NULL DEFAULT ${NOW},
      referrer TEXT,
      userAgent TEXT
    );
    CREATE INDEX IF NOT EXISTS clicksByLink ON clicks (linkId, id);
    CREATE VIEW IF NOT EXISTS linkDetails AS
      SELECT links.*, (SELECT count(*) FROM clicks WHERE linkId = links.id) AS clicks
      FROM links;
  `);
});
