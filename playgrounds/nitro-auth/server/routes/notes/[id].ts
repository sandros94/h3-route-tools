import { defineEndpoint } from "h3-route-tools";

import { requireUser } from "../../auth.ts";
import { deleteNote, readNote, renameNote } from "../../notes.ts";

export default defineEndpoint({
  middleware: [requireUser],
  get: readNote,
  patch: renameNote,
  delete: deleteNote,
});
