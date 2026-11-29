import * as v from "valibot";

export const Note = v.object({ id: v.number(), title: v.string() });
export const NewNote = v.object({ title: v.pipe(v.string(), v.minLength(1)) });

export const notes = [{ id: 1, title: "groceries" }];
