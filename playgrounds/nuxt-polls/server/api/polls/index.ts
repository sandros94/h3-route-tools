import type { DatabaseSync } from "node:sqlite";

import { useDatabase } from "nitro/database";
import * as v from "valibot";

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
      const poll = await addPoll(await event.req.json());
      event.res.status = 201;

      return poll;
    },
  },
});

/** Adds a poll with its options, open until it closes. */
async function addPoll({ question, options, closesAt }: v.InferOutput<typeof NewPoll>) {
  // nitro's `sqlite` connector is db0's `node-sqlite`, whose instance is a `node:sqlite` database
  const db = (await useDatabase().getInstance()) as DatabaseSync;

  // A transaction with no `await` inside: no other request writes in between
  db.exec("BEGIN");
  try {
    const { id, createdAt } = db
      .prepare("INSERT INTO polls (question, closesAt) VALUES (?, ?) RETURNING id, createdAt")
      .get(question, closesAt ?? null) as { id: number; createdAt: string };
    const added = db
      .prepare(
        "INSERT INTO pollOptions (pollId, position, label) SELECT ?, key, value FROM json_each(?) RETURNING position, label, votes",
      )
      .all(id, JSON.stringify(options)) as { position: number; label: string; votes: number }[];
    db.exec("COMMIT");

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
    db.exec("ROLLBACK");
    throw error;
  }
}
