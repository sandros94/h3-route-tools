import * as v from "valibot";

/** A whole number from a route param or a query value, a number when the client sends one. */
const Integer = v.pipe(v.union([v.string(), v.number()]), v.toNumber(), v.integer());

export const POLL_STATUSES = ["open", "closed"] as const;
export type PollStatus = (typeof POLL_STATUSES)[number];

/** The fewest and the most options a poll can have. */
export const POLL_OPTION_COUNT = { min: 2, max: 6 } as const;

/** The route params of the routes under `/api/polls/:id`. */
export const PollParams = v.object({ id: v.pipe(Integer, v.minValue(1)) });

/** The query of the poll list: a status to keep, and a page of `limit` polls after `offset`. */
export const PollFilter = v.object({
  status: v.optional(v.picklist(POLL_STATUSES)),
  limit: v.optional(v.pipe(Integer, v.minValue(1), v.maxValue(100)), 20),
  offset: v.optional(v.pipe(Integer, v.minValue(0)), 0),
});
