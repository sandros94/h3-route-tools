export const ISSUE_STATUSES = ["open", "in_progress", "closed"] as const;

export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const ISSUE_PRIORITIES = ["low", "medium", "high", "urgent"] as const;

export type IssuePriority = (typeof ISSUE_PRIORITIES)[number];

/** A project key: an uppercase letter, then one to nine uppercase letters or digits. */
export const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;
