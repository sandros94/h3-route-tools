import { z } from "zod";

import { ProjectParams } from "./projects";

export const ISSUE_STATUSES = ["open", "in_progress", "closed"] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const ISSUE_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type IssuePriority = (typeof ISSUE_PRIORITIES)[number];

/** The route params of the routes under `/api/projects/:key/issues/:number`. */
export const IssueParams = ProjectParams.extend({ number: z.coerce.number().int().positive() });
