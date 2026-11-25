import type { EndpointOperation } from "h3-route-tools";
import type { ToFetchdts } from "h3-route-tools/fetchdts";

interface Routes {
  "/api/projects": {
    GET: EndpointOperation<
      typeof import("../server/api/projects/index.get.ts").default,
      "/api/projects",
      "GET"
    >;
  };
  "/api/projects/:id": {
    GET: EndpointOperation<
      typeof import("../server/api/projects/[id].get.ts").default,
      "/api/projects/:id",
      "GET"
    >;
  };
}

const useApi = createUseFetch({ routes: {} as ToFetchdts<Routes> });

export async function checkCreateUseFetch() {
  const { data: projects } = await useApi("/api/projects");
  const createdAt: string | undefined = projects.value?.[0]?.createdAt;

  const { data: project } = await useApi("/api/projects/web");
  const labels: unknown[] | undefined = project.value?.labels;

  // @ts-expect-error no route answers /api/nope
  await useApi("/api/nope");

  // @ts-expect-error no DELETE route matches /api/projects/web
  await useApi("/api/projects/web", { method: "DELETE" });

  return { createdAt, labels };
}
