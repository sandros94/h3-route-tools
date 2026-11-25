import type { InferRoutes } from "h3-route-tools";
import { createEndpointFetch } from "h3-route-tools/fetch";
import { FetchError } from "ofetch";

import { app, comments, issue, issues, project, projects } from "./endpoints.check.ts";

type Routes = InferRoutes<{
  "/projects": typeof projects;
  "/projects/:projectId": typeof project;
  "/projects/:projectId/issues": typeof issues;
  "/projects/:projectId/issues/:number": typeof issue;
  "/projects/:projectId/issues/:number/comments": typeof comments;
}>;

const $fetch = createEndpointFetch<Routes>({ fetch: app.request, retry: 0 });

const all = await $fetch("/projects");
console.log(
  "projects",
  all.map((p) => p.id),
);

const web = await $fetch("/projects/:projectId", { params: { projectId: "web" } });
console.log("project", web.name, web.labels.length, "labels");

const open = await $fetch("/projects/web/issues", { query: { status: "open" } });
console.log(
  "open issues",
  open.map((i) => `#${i.number} ${i.title}`),
);

const created = await $fetch("/projects/:projectId/issues", {
  method: "POST",
  params: { projectId: "web" },
  body: { title: "Typed client", priority: "low", labelIds: ["bug"] },
});
console.log("created", created.number, created.createdAt);

const closed = await $fetch("/projects/:projectId/issues/:number", {
  method: "PATCH",
  params: { projectId: "web", number: created.number },
  headers: { "content-type": "application/merge-patch+json" },
  body: { status: "closed" },
});
console.log("patched", closed.status);

await $fetch(`/projects/web/issues/${created.number}/comments`, {
  method: "POST",
  body: { author: "sandro", body: "Shipped." },
});
console.log("comments", (await $fetch(`/projects/web/issues/${created.number}/comments`)).length);

const missing = await $fetch.raw("/projects/web/issues/999", { ignoreResponseError: true });
console.log("missing issue", missing.status);

try {
  await $fetch("/projects/nope");
} catch (error) {
  if (!(error instanceof FetchError)) throw error;
  console.log("missing project", error.status, error.data?.message);
}
