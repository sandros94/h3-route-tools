import { mkdir, writeFile } from "node:fs/promises";

import {
  formatDiagnostics,
  generateOpenAPIDocument,
  getRouteEntries,
} from "h3-route-tools/openapi";

import { app } from "./app.ts";
import { openapi } from "./openapi.ts";

const { document, diagnostics } = await generateOpenAPIDocument(getRouteEntries(app), openapi);
if (diagnostics.length > 0) console.warn(formatDiagnostics(diagnostics));
if (diagnostics.some(({ severity }) => severity === "error")) process.exit(1);

const out = new URL(".output/", import.meta.url);
await mkdir(out, { recursive: true });
await writeFile(new URL("openapi.json", out), JSON.stringify(document));
