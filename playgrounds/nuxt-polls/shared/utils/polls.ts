export const POLL_STATUSES = ["open", "closed"] as const;

export type PollStatus = (typeof POLL_STATUSES)[number];

/** The fewest and the most options a poll can have. */
export const POLL_OPTIONS = { min: 2, max: 6 } as const;
