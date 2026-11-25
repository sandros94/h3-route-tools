import { H3 } from "h3";
import { defineEndpoints } from "h3-route-tools";
import type { InferRoutes } from "h3-route-tools";

import { issueRoutes } from "./src/issues.ts";
import { projectRoutes } from "./src/projects.ts";

export const endpoints = defineEndpoints({ ...projectRoutes, ...issueRoutes });

export type Routes = InferRoutes<typeof endpoints>;

export const app = new H3().register(endpoints);
