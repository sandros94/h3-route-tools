import type { DatabaseSync } from "node:sqlite";

import { useDatabase } from "nitro/database";
import * as v from "valibot";

/** A whole number from a query value, a number when the client sends one. */
const Integer = v.pipe(v.union([v.string(), v.number()]), v.toNumber(), v.integer());

/** The query of the poll list: a status to keep, and a page of `limit` polls after `offset`. */
const PollFilter = v.object({
  status: v.optional(v.picklist(POLL_STATUSES)),
  limit: v.optional(v.pipe(Integer, v.minValue(1), v.maxValue(100)), POLL_PAGE_SIZE),
  offset: v.optional(v.pipe(Integer, v.minValue(0)), 0),
});

/** A new poll: its question, its options and when it closes, a time in the future, none for never. */
const NewPoll = v.object({
  question: v.pipe(
    v.string(),
    v.trim(),
    v.nonEmpty("Write the question"),
    v.maxLength(200, "Keep the question to 200 characters"),
  ),
  options: v.pipe(
    v.array(
      v.pipe(
        v.string(),
        v.trim(),
        v.nonEmpty("Write the option"),
        v.maxLength(100, "Keep the option to 100 characters"),
      ),
    ),
    v.minLength(POLL_OPTION_COUNT.min, `Give at least ${POLL_OPTION_COUNT.min} options`),
    v.maxLength(POLL_OPTION_COUNT.max, `Give at most ${POLL_OPTION_COUNT.max} options`),
  ),
  closesAt: v.optional(
    v.pipe(
      v.string(),
      v.isoTimestamp(),
      v.transform((date) => new Date(date).toISOString()),
      v.check((date) => date > new Date().toISOString(), "Pick a time in the future"),
    ),
  ),
});

export default defineEndpoint({
  get: {
    validate: { query: PollFilter, response: v.array(Poll) },
    handler: (event) => listPolls(getEndpointInput(event).query),
  },
  post: {
    validate: {
      body: NewPoll,
      response: { 201: Poll },
    },
    handler: async (event) => {
      const poll = await addPoll(await event.validated.body());
      event.res.status = 201;

      return poll;
    },
  },
});

/** A page of the polls, newest first, of one status or of both. */
async function listPolls({ status, limit, offset }: v.InferOutput<typeof PollFilter>) {
  const { rows } = await useDatabase().sql<{ rows: PollRow[] }>`
    SELECT * FROM (
      SELECT id, question, options, closesAt, createdAt,
        CASE WHEN closesAt <= ${new Date().toISOString()} THEN 'closed' ELSE 'open' END AS status
      FROM pollDetails
    )
    WHERE ${status ?? null} IS NULL OR status = ${status ?? null}
    ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}
  `;
  return rows.map(toPoll);
}

/** Adds a poll with its options, open until it closes. */
async function addPoll({ question, options, closesAt }: v.InferOutput<typeof NewPoll>) {
  // nitro's `sqlite` connector is db0's `node-sqlite`, whose instance is a `node:sqlite` database
  const db = (await useDatabase().getInstance()) as DatabaseSync;

  // A transaction with no `await` inside: no other request writes in between
  db.exec(/* sql */ `BEGIN`);
  try {
    const { id, createdAt } = db
      .prepare(
        /* sql */ `INSERT INTO polls (question, closesAt) VALUES (?, ?) RETURNING id, createdAt`,
      )
      .get(question, closesAt ?? null) as { id: number; createdAt: string };
    const added = db
      .prepare(
        /* sql */ `INSERT INTO pollOptions (pollId, position, label) SELECT ?, key, value FROM json_each(?) RETURNING position, label, votes`,
      )
      .all(id, JSON.stringify(options)) as { position: number; label: string; votes: number }[];
    db.exec(/* sql */ `COMMIT`);

    return {
      id,
      question,
      options: added
        .sort((a, b) => a.position - b.position)
        .map(({ label, votes }) => ({ label, votes })),
      status: "open" as const,
      closesAt: closesAt ?? null,
      createdAt,
    };
  } catch (error) {
    db.exec(/* sql */ `ROLLBACK`);
    throw error;
  }
}
