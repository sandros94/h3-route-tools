import { z } from "zod";

/** The body of an error the API answers with. */
export const APIError = z.object({ status: z.number(), message: z.string() });
