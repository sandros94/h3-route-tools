import { createEndpointFetch } from "h3-route-tools/fetch";

const $fetch = createEndpointFetch({ baseURL: "http://localhost:3000" });

export async function checkRoutes() {
  const projects = await $fetch("/projects");
  const project = await $fetch("/projects/:id", { routerParams: { id: "web" } });
  const issues = await $fetch("/projects/web/issues", { query: { status: "open" } });
  const created = await $fetch("/projects/web/issues", { method: "POST", body: { title: "Bug" } });

  // @ts-expect-error `/projects` is served by `index.get.ts` only
  await $fetch("/projects", { method: "POST" });
  // @ts-expect-error `status` is a picklist
  await $fetch("/projects/web/issues", { query: { status: "nope" } });
  // @ts-expect-error no route matches
  await $fetch("/nope");

  return {
    names: projects.map((p) => p.name),
    labels: project.labels,
    numbers: issues.map((i) => i.number),
    title: created.title,
  };
}
