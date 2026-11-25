import { defineEndpoint } from "h3-route-tools";
import * as v from "valibot";

import { currentUser, requireRole } from "./auth.ts";

export const NoteParams = v.object({
  id: v.pipe(v.string(), v.digits(), v.transform(Number)),
});

export const Note = v.object({
  id: v.number(),
  ownerId: v.string(),
  title: v.string(),
  body: v.string(),
});
export type Note = v.InferOutput<typeof Note>;

export const NewNote = v.object({
  title: v.pipe(v.string(), v.minLength(1)),
  body: v.optional(v.string(), ""),
});

export const Problem = v.object({ message: v.string() });

const notes = new Map<number, Note & { internal: string }>();
let nextId = 1;

export function listNotes(ownerId: string): Note[] {
  return [...notes.values()].filter((note) => note.ownerId === ownerId);
}

export function addNote(ownerId: string, input: v.InferOutput<typeof NewNote>): Note {
  const note = { id: nextId++, ownerId, ...input, internal: "audit-trail" };
  notes.set(note.id, note);
  return note;
}

export const readNote = defineEndpoint({
  method: "GET",
  validate: { params: NoteParams, response: { 200: Note, 404: Problem } },
  handler: (event) => {
    const note = notes.get(event.context.validated.params.id);
    if (note && note.ownerId === currentUser(event).id) return note;
    event.res.status = 404;
    return { message: "Note not found" };
  },
});

export const renameNote = defineEndpoint({
  method: "PATCH",
  validate: {
    params: NoteParams,
    body: v.object({ title: v.pipe(v.string(), v.minLength(1)) }),
    response: { 200: Note, 404: Problem },
  },
  handler: async (event) => {
    const note = notes.get(event.context.validated.params.id);
    if (!note || note.ownerId !== currentUser(event).id) {
      event.res.status = 404;
      return { message: "Note not found" };
    }
    note.title = (await event.req.json()).title;
    return note;
  },
});

export const deleteNote = defineEndpoint({
  method: "DELETE",
  middleware: [requireRole("admin")],
  validate: { params: NoteParams, response: { 204: v.undefined(), 404: Problem } },
  handler: (event) => {
    if (notes.delete(event.context.validated.params.id)) {
      event.res.status = 204;
      return undefined;
    }
    event.res.status = 404;
    return { message: "Note not found" };
  },
});
