import { defineEndpoint } from "h3-route-tools";
import * as v from "valibot";

import { NewNote, Note, notes } from "../../utils/notes.ts";

export default defineEndpoint({
  validate: { params: v.object({ id: v.pipe(v.string(), v.toNumber(), v.integer()) }) },

  get: {
    openapi: { operationId: "getNote" },
    validate: { response: { 200: Note, 404: v.object({ message: v.string() }) } },
    handler: (event) => {
      const note = notes.find(({ id }) => id === event.context.validated.params.id);
      if (note) return note;

      event.res.status = 404;

      return { message: "Note not found" };
    },
  },
  patch: {
    openapi: { operationId: "updateNote" },
    validate: { body: NewNote, response: Note },
    handler: async (event) => ({
      id: event.context.validated.params.id,
      title: (await event.req.json()).title,
    }),
  },
});
