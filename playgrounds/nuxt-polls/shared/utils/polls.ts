export const POLL_STATUSES = ["open", "closed"] as const;
export type PollStatus = (typeof POLL_STATUSES)[number];

/** The fewest and the most options a poll can have. */
export const POLL_OPTION_COUNT = { min: 2, max: 6 } as const;

/** The polls of a page of the list, when a request sets no `limit`. */
export const POLL_PAGE_SIZE = 20;
