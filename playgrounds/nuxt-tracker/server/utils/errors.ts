import { z } from "zod";

/** The body of an error the API answers with. */
export const ApiError = z.object({ status: z.number(), message: z.string() });
