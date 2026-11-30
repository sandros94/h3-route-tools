import { serve } from "h3";

import { app } from "./app.mjs";

const server = serve(app, { port: Number(process.env.PORT), hostname: "127.0.0.1", silent: true });
await server.ready();
console.log(`READY ${server.url}`);
