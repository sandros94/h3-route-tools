import { z } from "zod";

/** The text of a note, auto-imported by the app and the server alike. */
export const NoteText = z.string().min(1);
