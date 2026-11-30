// A route module as a nitro or Nuxt build writes it from `server/api`: one key per route in rou3
// syntax (`[id]` becomes `:id`, `[...path]` becomes `**:path`), each method file typed through
// `EndpointOperation` and registering its method, each method-less file typed through
// `EndpointRoute`.
import type { EndpointOperation, EndpointRoute } from "../../../src/index.ts";

export interface Routes {
  "/api/projects": EndpointRoute<
    typeof import("./server/api/projects/index.ts").default,
    "/api/projects"
  >;
  "/api/projects/:id": {
    "GET": EndpointOperation<
      typeof import("./server/api/projects/[id].get.ts").default,
      "/api/projects/:id",
      "GET"
    >;
    "DELETE": EndpointOperation<
      typeof import("./server/api/projects/[id].delete.ts").default,
      "/api/projects/:id",
      "DELETE"
    >;
    "~registered": "GET" | "DELETE";
  };
  "/api/files/**:path": EndpointRoute<
    typeof import("./server/api/files/[...path].ts").default,
    "/api/files/**:path"
  >;
  "/api/health": EndpointRoute<typeof import("./server/api/health.ts").default, "/api/health">;
}
