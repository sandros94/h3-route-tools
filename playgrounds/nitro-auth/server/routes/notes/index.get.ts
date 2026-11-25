import { defineEndpoint } from "h3-route-tools";
import * as v from "valibot";

import { currentUser, requireUser } from "../../auth.ts";
import { Note, listNotes } from "../../notes.ts";

export default defineEndpoint({
  method: "GET",
  middleware: [requireUser],
  validate: { response: v.array(Note) },
  handler: (event) => listNotes(currentUser(event).id),
});
