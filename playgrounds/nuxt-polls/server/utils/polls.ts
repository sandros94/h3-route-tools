import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import * as v from "valibot";

/** A whole number from a route param, a number when the client sends one. */
const Integer = v.pipe(v.union([v.string(), v.number()]), v.toNumber(), v.integer());

/** The route params of the routes under `/api/polls/:id`. */
export const PollParams = v.object({ id: v.pipe(Integer, v.minValue(1)) });

/** An ISO 8601 timestamp, with its offset. */
const Timestamp = v.pipe(v.string(), v.isoTimestamp());

/** A poll as the API answers it, with the votes of each option. */
export const Poll = v.object({
  id: v.number(),
  question: v.string(),
  options: v.array(v.object({ label: v.string(), votes: v.number() })),
  status: v.picklist(POLL_STATUSES),
  closesAt: v.nullable(Timestamp),
  createdAt: Timestamp,
});
type Poll = v.InferOutput<typeof Poll>;

/** The `404` of an id no poll has. */
export function createPollNotFoundError(id: number): HTTPError {
  return HTTPError.status(404, "Not Found", { message: `No poll ${id}` });
}

/** The poll of an id, answering `404` when there is none. */
export async function requirePoll(id: number): Promise<Poll> {
  const { rows } = await useDatabase().sql<{ rows: PollRow[] }>`
    SELECT id, question, options, closesAt, createdAt,
      CASE WHEN closesAt <= ${new Date().toISOString()} THEN 'closed' ELSE 'open' END AS status
    FROM pollDetails WHERE id = ${id}
  `;
  const row = rows[0];
  if (!row) throw createPollNotFoundError(id);

  return toPoll(row);
}

/** A row of the `pollDetails` view: a poll with its options as JSON text. */
export interface PollRow extends Omit<Poll, "options"> {
  options: string;
}

/** A row of the `pollDetails` view, its options parsed. */
export function toPoll({ options, ...row }: PollRow): Poll {
  return { ...row, options: JSON.parse(options) as Poll["options"] };
}
