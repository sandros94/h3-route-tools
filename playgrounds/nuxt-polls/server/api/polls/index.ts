import { useDatabase } from "nitro/database";
import * as v from "valibot";

/** A new poll: its question, its options and when it closes, a time in the future. */
const PollBody = v.object({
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
    v.minLength(POLL_OPTIONS.min, `Give at least ${POLL_OPTIONS.min} options`),
    v.maxLength(POLL_OPTIONS.max, `Give at most ${POLL_OPTIONS.max} options`),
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
      body: PollBody,
      response: { 201: Poll },
    },
    handler: async (event) => {
      const { question, options, closesAt } = await event.req.json();
      const db = useDatabase();
      const { rows } = await db.sql<{ rows: { id: number }[] }> /* sql */ `
        INSERT INTO polls (question, closesAt) VALUES (${question}, ${closesAt ?? null})
        RETURNING id
      `;
      const { id } = rows[0]!;
      await db.sql`
        INSERT INTO pollOptions (pollId, position, label)
        SELECT ${id}, key, value FROM json_each(${JSON.stringify(options)})
      `;
      event.res.status = 201;
      return requirePoll(id);
    },
  },
});
