import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import { z } from "zod";

/** A poll as the API answers it, with the votes of each option. */
export const Poll = z.object({
  id: z.number(),
  question: z.string(),
  options: z.array(z.object({ label: z.string(), votes: z.number() })),
  status: z.enum(POLL_STATUSES),
  closesAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

type Poll = z.infer<typeof Poll>;

/** A row of the `pollDetails` view: a poll with its options as JSON text. */
interface PollRow extends Omit<Poll, "options"> {
  options: string;
}

/** The route params of the routes under `/api/polls/:id`. */
export const PollParams = z.object({ id: z.coerce.number().int().positive() });

/** The query of the poll list: a status to keep, and a page of `limit` polls after `offset`. */
export const PollFilter = z.object({
  status: z.enum(POLL_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

/** A page of the polls, newest first, of one status or of both. */
export async function listPolls({
  status,
  limit,
  offset,
}: z.infer<typeof PollFilter>): Promise<Poll[]> {
  const { rows } = await useDatabase().sql<{ rows: PollRow[] }> /* sql */ `
    SELECT * FROM pollDetails WHERE ${status ?? null} IS NULL OR status = ${status ?? null}
    ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}
  `;
  return rows.map(pollOf);
}

/** The poll of an id, answering `404` when there is none. */
export async function requirePoll(id: number): Promise<Poll> {
  const { rows } = await useDatabase().sql<{ rows: PollRow[] }> /* sql */ `
    SELECT * FROM pollDetails WHERE id = ${id}
  `;
  if (!rows[0]) throw HTTPError.status(404, "Not Found", { message: `No poll ${id}` });
  return pollOf(rows[0]);
}

function pollOf({ options, ...row }: PollRow): Poll {
  return { ...row, options: JSON.parse(options) as Poll["options"] };
}
