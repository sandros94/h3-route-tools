import { createEndpointFetch } from "h3-route-tools/fetch";

import type { Routes } from "./generated/app.ts";

/** The generated app's route map as a typed `$fetch`. */
export const $fetch = createEndpointFetch<Routes>();
