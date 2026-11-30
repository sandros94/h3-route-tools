import { definePlugin } from "nitro";
import { useDatabase } from "nitro/database";

const NOW = /* sql */ `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;

export default definePlugin(async () => {
  await useDatabase().exec(/* sql */ `
    CREATE TABLE IF NOT EXISTS polls (
      id INTEGER PRIMARY KEY,
      question TEXT NOT NULL,
      closesAt TEXT,
      createdAt TEXT NOT NULL DEFAULT (${NOW})
    );
    CREATE TABLE IF NOT EXISTS pollOptions (
      pollId INTEGER NOT NULL REFERENCES polls (id),
      position INTEGER NOT NULL,
      label TEXT NOT NULL,
      votes INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (pollId, position)
    );
    CREATE VIEW IF NOT EXISTS pollDetails AS
      SELECT polls.*,
        CASE WHEN closesAt <= ${NOW} THEN 'closed' ELSE 'open' END AS status,
        (
          SELECT json_group_array(json_object('label', label, 'votes', votes))
          FROM (SELECT label, votes FROM pollOptions WHERE pollId = polls.id ORDER BY position)
        ) AS options
      FROM polls;
  `);
});
