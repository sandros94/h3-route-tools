import { createEndpointFetch } from "h3-route-tools/fetch";

const $fetch = createEndpointFetch({ baseURL: "http://localhost:3000" });

export async function checkRoutes() {
  const projects = await $fetch("/api/projects");
  const created = await $fetch("/api/projects/:projectId/issues", {
    method: "POST",
    routerParams: { projectId: "web" },
    body: { title: "Typed through the sub-app" },
  });
  const stats = await $fetch("/api/admin/stats", { headers: { authorization: "Bearer admin" } });

  // @ts-expect-error `/api/projects` answers GET only
  await $fetch("/api/projects", { method: "POST" });
  // @ts-expect-error an issue title is a string
  await $fetch("/api/projects/web/issues", { method: "POST", body: { title: 1 } });
  // @ts-expect-error no route matches
  await $fetch("/nope");

  return {
    ids: projects.map((p) => p.id),
    title: created.title,
    counts: stats.map((s) => s.issues),
  };
}
