import { createEndpointFetch } from "h3-route-tools/fetch";

const $fetch = createEndpointFetch({ baseURL: "http://localhost:3000" });

export async function checkRoutes() {
  const headers = { authorization: "Bearer member-token" };
  const me = await $fetch("/me", { headers });
  const notes = await $fetch("/notes", { headers });
  const created = await $fetch("/notes", { method: "POST", headers, body: { title: "groceries" } });
  const note = await $fetch("/notes/:id", { routerParams: { id: String(created.id) }, headers });
  const renamed = await $fetch(`/notes/${created.id}`, {
    method: "PATCH",
    headers,
    body: { title: "errands" },
  });
  await $fetch("/notes/1", { method: "DELETE", headers });

  // @ts-expect-error `/notes` is served by `index.get.ts` and `index.post.ts` only
  await $fetch("/notes", { method: "PUT" });
  // @ts-expect-error the title of a renamed note is a string
  await $fetch("/notes/1", { method: "PATCH", body: { title: 1 } });
  // @ts-expect-error no route matches
  await $fetch("/nope");

  return { role: me.role, count: notes.length, note, title: renamed };
}
