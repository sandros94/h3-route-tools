import { H3 } from "h3";
import { defineEndpoint, defineEndpoints } from "h3-route-tools";
import type { InferRoutes } from "h3-route-tools";

import { admin } from "./src/admin.ts";
import { api } from "./src/api.ts";

const health = defineEndpoint({ method: "GET", handler: () => ({ ok: true }) });

export const routes = defineEndpoints({ "/api": api, "/admin": admin, "/health": health });

export type Routes = InferRoutes<typeof routes>;

export const app = new H3().register(routes);
