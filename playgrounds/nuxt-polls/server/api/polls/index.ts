import { useDatabase } from "nitro/database";
import { z } from "zod";

export default defineEndpoint({
  get: {
    validate: { query: PollFilter, response: z.array(Poll) },
    handler: (event) => listPolls(getEndpointInput(event).query),
  },
  post: {
    validate: {
      body: z.object({
        question: z.string().trim().min(1).max(200),
        options: z
          .array(z.string().trim().min(1).max(100))
          .min(POLL_OPTIONS.min)
          .max(POLL_OPTIONS.max),
        closesAt: z.iso
          .datetime({ offset: true })
          .transform((date) => new Date(date).toISOString())
          .refine((date) => date > new Date().toISOString(), "The closing time is in the past")
          .optional(),
      }),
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
