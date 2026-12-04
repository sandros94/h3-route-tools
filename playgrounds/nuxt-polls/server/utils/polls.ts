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

/** The poll of an id, answering `404` when there is none. */
export async function requirePoll(id: number): Promise<Poll> {
  const { rows } = await useDatabase().sql<{ rows: PollRow[] }> /* sql */ `
    SELECT * FROM pollDetails WHERE id = ${id}
  `;
  if (!rows[0]) throw HTTPError.status(404, "Not Found", { message: `No poll ${id}` });

  return toPoll(rows[0]);
}

/** A page of the polls, newest first, of one status or of both. */
export async function listPolls({
  status,
  limit,
  offset,
}: v.InferOutput<typeof PollFilter>): Promise<Poll[]> {
  const { rows } = await useDatabase().sql<{ rows: PollRow[] }> /* sql */ `
    SELECT * FROM pollDetails WHERE ${status ?? null} IS NULL OR status = ${status ?? null}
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
