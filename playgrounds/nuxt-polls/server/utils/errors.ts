import * as v from "valibot";

/** The body of an error the API answers with. */
export const APIError = v.object({ status: v.number(), message: v.string() });
