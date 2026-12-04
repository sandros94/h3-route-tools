import { z } from "zod";

/** A comment as the API answers it. */
export const IssueComment = z.object({
  id: z.number(),
  author: z.string(),
  body: z.string(),
  createdAt: z.iso.datetime(),
});
