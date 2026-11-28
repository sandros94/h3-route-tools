import { defineEndpoint } from "h3-route-tools";
import * as v from "valibot";

import { Note, notes } from "../../lib/notes.ts";

export default defineEndpoint({
  method: "GET",
  validate: { response: v.array(Note) },
  handler: () => notes,
});
