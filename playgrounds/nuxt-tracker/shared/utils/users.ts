import { z } from "zod";

/** A user as the API answers it and the session holds it, the password hash left out. */
export const User = z.object({
  id: z.number(),
  username: z.string(),
  createdAt: z.iso.datetime(),
});
