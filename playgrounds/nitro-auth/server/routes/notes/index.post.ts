import { defineEndpoint } from "h3-route-tools";

import { currentUser, requireUser } from "../../auth.ts";
import { NewNote, Note, addNote } from "../../notes.ts";

export default defineEndpoint({
  method: "POST",
  middleware: [requireUser],
  validate: { body: NewNote, response: { 201: Note } },
  handler: async (event) => {
    const note = addNote(currentUser(event).id, await event.req.json());
    event.res.status = 201;
    return note;
  },
});
