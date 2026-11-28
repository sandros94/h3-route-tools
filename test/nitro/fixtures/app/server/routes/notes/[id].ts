import { defineEndpoint } from "h3-route-tools";
import * as v from "valibot";

import { NewNote, Note, NoteParams, notes } from "../../lib/notes.ts";

export default defineEndpoint({
  validate: { params: NoteParams },
  get: {
    validate: { response: { 200: Note, 404: v.object({ message: v.string() }) } },
    handler: (event) => {
      const note = notes.find(({ id }) => id === event.context.validated.params.id);
      if (note) return note;
      event.res.status = 404;
      return { message: "Note not found" };
    },
  },
  patch: {
    validate: { body: NewNote, response: Note },
    handler: async (event) => ({
      id: event.context.validated.params.id,
      title: (await event.req.json()).title,
    }),
  },
});
