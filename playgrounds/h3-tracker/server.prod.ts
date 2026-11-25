import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { serveStatic } from "h3";
import { serve } from "srvx";

import { app } from "./app.ts";

const document = fileURLToPath(new URL("openapi.json", import.meta.url));

app.get("/_openapi.json", (event) =>
  serveStatic(event, {
    getMeta: async () => {
      const { size, mtime } = await stat(document);
      return { type: "application/json", size, mtime };
    },
    getContents: () => readFile(document),
  }),
);

serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 3000) });
