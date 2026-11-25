import { defineOpenAPIHandler } from "h3-route-tools/openapi";
import { serve } from "srvx";

import { app } from "./app.ts";
import { openapi } from "./openapi.ts";

app.get("/_openapi.json", defineOpenAPIHandler(openapi));

serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 3000) });
