import type { z } from "zod";

import type { User as UserSchema } from "../utils/users";

declare module "#auth-utils" {
  /** The signed-in user the session holds. */
  interface User extends z.infer<typeof UserSchema> {}
}

export {};
