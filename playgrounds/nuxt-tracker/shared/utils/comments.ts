import { z } from "zod";

/** The text of a comment, in plain text. */
export const CommentText = z.string().trim().min(1, "Write a comment").max(10_000);
