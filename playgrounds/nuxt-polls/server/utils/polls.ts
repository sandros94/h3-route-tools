import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import * as v from "valibot";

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
  const { rows } = await useDatabase().sql<{ rows: PollRow[] }> /* sql */ `
    SELECT id, question, options, closesAt, createdAt,
      CASE WHEN closesAt <= ${new Date().toISOString()} THEN 'closed' ELSE 'open' END AS status
    FROM pollDetails WHERE id = ${id}
  `;
  const row = rows[0];
  if (!row) throw createPollNotFoundError(id);

  return toPoll(row);
}

/** A page of the polls, newest first, of one status or of both. */
export async function listPolls({
  status,
  limit,
  offset,
}: v.InferOutput<typeof PollFilter>): Promise<Poll[]> {
  const { rows } = await useDatabase().sql<{ rows: PollRow[] }> /* sql */ `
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

// #region internal

/** A row of the `pollDetails` view: a poll with its options as JSON text. */
interface PollRow extends Omit<Poll, "options"> {
  options: string;
}

function toPoll({ options, ...row }: PollRow): Poll {
  return { ...row, options: JSON.parse(options) as Poll["options"] };
}

// #endregion
