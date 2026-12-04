import { HTTPError } from "nitro/h3";
import { z } from "zod";

/** The body of an error the API answers with. */
export const APIError = z.object({ status: z.number(), message: z.string() });

/** The `409` of a write that found nothing, though what it writes passes every check when read again. */
export function createChangedError(subject: string): HTTPError {
  return HTTPError.status(409, "Conflict", { message: `${subject} changed meanwhile` });
}
