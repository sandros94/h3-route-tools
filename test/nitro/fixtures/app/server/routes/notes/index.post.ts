import { defineEndpoint } from "h3-route-tools";

import { NewNote, Note, notes } from "../../utils/notes.ts";

export default defineEndpoint({
  method: "POST",
  validate: { body: NewNote, response: { 201: Note } },

  handler: async (event) => {
    const { title } = await event.validated.body();

    event.res.status = 201;

    return { id: notes.length + 1, title };
  },
});
