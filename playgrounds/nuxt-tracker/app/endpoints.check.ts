import { createEndpointFetch } from "h3-route-tools/fetch";

export async function checkEndpointClient() {
  const api = createEndpointFetch();

  const created = await api("/api/projects/:id/issues", {
    method: "POST",
    routerParams: { id: "web" },
    body: { title: "Checkout fails", priority: "high" },
  });
  const title: string = created.title;
  const createdAt: string = created.createdAt;

  // @ts-expect-error createdAt arrives as a string over the wire
  const asDate: Date = created.createdAt;

  await api("/api/projects/web/issues", {
    method: "POST",
    // @ts-expect-error "critical" is not a priority
    body: { title: "Checkout fails", priority: "critical" },
  });

  // @ts-expect-error a plain handler answers no endpoint operation
  await api("/api/projects");

  // @ts-expect-error no endpoint answers /api/nope
  await api("/api/nope");

  const issue = await api("/api/projects/:id/issues/:number", {
    routerParams: { id: "web", number: 1 },
    query: { expand: "comments" },
  });
  const status: "open" | "in_progress" | "closed" = issue.status;

  const patched = await api("/api/projects/web/issues/1", {
    method: "PATCH",
    body: { status: "closed" },
  });
  const patchedTitle: string = patched.title;

  await api("/api/projects/web/issues/1", {
    method: "PATCH",
    // @ts-expect-error "done" is not a status
    body: { status: "done" },
  });

  // @ts-expect-error the issue endpoint answers no DELETE
  await api("/api/projects/web/issues/1", { method: "DELETE" });

  const hits = await api("/api/search", { query: { q: "web", limit: 5 } });
  const hitName: string | undefined = hits[0]?.name;

  // @ts-expect-error q is required
  await api("/api/search", { query: { limit: 5 } });

  const form = new FormData();
  form.set("file", new File(["x"], "x.txt"));
  const attached = await api("/api/projects/web/attachments", { method: "POST", body: form });
  const size: number = attached.size;

  return { title, createdAt, asDate, status, patchedTitle, hitName, size };
}

export async function checkRequestClient() {
  const api = useRequestEndpointFetch();
  const me = await api("/api/me");
  const session: string | null = me.session;

  const issue = await api("/api/projects/:id/issues/:number", {
    routerParams: { id: "web", number: 1 },
  });
  const title: string = issue.title;

  // @ts-expect-error a pattern path needs its params
  await api("/api/projects/:id/issues/:number");

  // @ts-expect-error no endpoint answers /api/you
  await api("/api/you");

  return { session, title };
}

export async function checkGlobalClient() {
  const me = await $endpointFetch("/api/me");
  const session: string | null = me.session;

  const patched = await $endpointFetch("/api/projects/web/issues/1", {
    method: "PATCH",
    body: { status: "closed" },
  });
  const status: "open" | "in_progress" | "closed" = patched.status;

  await $endpointFetch("/api/projects/:id/issues/:number", {
    // @ts-expect-error slug is not a param of the route
    routerParams: { id: "web", slug: 1 },
  });

  // @ts-expect-error a plain handler answers no endpoint operation
  await $endpointFetch("/api/projects");

  return { session, status };
}
