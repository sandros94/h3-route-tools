/*
 * Serves the app of `app.mjs` on 127.0.0.1 at the port in `PORT` and prints `READY <url>` once
 * it listens. `matrix.mjs` runs it on node, bun and deno: `PORT=3000 node test/core/runtime/serve.mjs`.
 */
import { serve } from "h3";

import { app } from "./app.mjs";

const server = serve(app, { port: Number(process.env.PORT), hostname: "127.0.0.1", silent: true });
await server.ready();
console.log(`READY ${server.url}`);
