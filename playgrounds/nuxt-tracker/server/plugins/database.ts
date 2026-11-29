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
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY,
      key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      ownerId INTEGER NOT NULL REFERENCES users (id),
      createdAt TEXT NOT NULL DEFAULT ${NOW}
    );
    CREATE TABLE IF NOT EXISTS issues (
      id INTEGER PRIMARY KEY,
      projectId INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
      number INTEGER NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      priority TEXT NOT NULL DEFAULT 'medium',
      labels TEXT NOT NULL DEFAULT '[]',
      assigneeId INTEGER REFERENCES users (id) ON DELETE SET NULL,
      authorId INTEGER NOT NULL REFERENCES users (id),
      createdAt TEXT NOT NULL DEFAULT ${NOW},
      updatedAt TEXT NOT NULL DEFAULT ${NOW},
      UNIQUE (projectId, number)
    );
    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY,
      issueId INTEGER NOT NULL REFERENCES issues (id) ON DELETE CASCADE,
      authorId INTEGER NOT NULL REFERENCES users (id),
      body TEXT NOT NULL,
      createdAt TEXT NOT NULL DEFAULT ${NOW}
    );
    CREATE VIEW IF NOT EXISTS projectDetails AS
      SELECT projects.*, owner.username AS owner,
        (SELECT count(*) FROM issues WHERE projectId = projects.id AND status != 'closed') AS openIssues
      FROM projects
      JOIN users AS owner ON owner.id = projects.ownerId;
    CREATE VIEW IF NOT EXISTS issueDetails AS
      SELECT issues.*, assignee.username AS assignee, author.username AS author
      FROM issues
      LEFT JOIN users AS assignee ON assignee.id = issues.assigneeId
      JOIN users AS author ON author.id = issues.authorId;
  `);
});
