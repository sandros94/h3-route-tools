import { createEndpointFetch } from "h3-route-tools/fetch";

import type { Routes } from "./generated/app.ts";

declare module "h3-route-tools/fetch" {
  interface EndpointRoutes extends Routes {}
}

/** The generated app's route map registered as `EndpointRoutes`, a `$fetch` without a type argument. */
export const $fetch = createEndpointFetch();
