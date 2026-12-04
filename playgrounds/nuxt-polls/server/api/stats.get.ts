import { useDatabase } from "nitro/database";
import * as v from "valibot";

export default defineEndpoint({
  validate: {
    response: v.object({ open: v.number(), closed: v.number() }),
  },

  handler: async () => {
    const { rows } = await useDatabase().sql<{
      rows: { status: PollStatus; count: number }[];
    }> /* sql */ `
      SELECT CASE WHEN closesAt <= ${new Date().toISOString()} THEN 'closed' ELSE 'open' END AS status,
        count(*) AS count
      FROM polls GROUP BY status
    `;

    const counts = { open: 0, closed: 0 };
    for (const { status, count } of rows) counts[status] = count;

    return counts;
  },
});
