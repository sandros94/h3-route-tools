#!/usr/bin/env node
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { createNitro } from "nitro/builder";

import { writeRouteTypes } from "./index.ts";

const { positionals } = parseArgs({ allowPositionals: true });
const [command, dir = "."] = positionals;

if (command !== "prepare") {
  console.error("Usage: route-tools-nitro prepare [dir]");
  process.exit(1);
}

const nitro = await createNitro({ rootDir: resolve(dir), dev: false });
try {
  const changed = await writeRouteTypes(nitro);
  console.log(
    changed.length > 0
      ? `route-tools: wrote ${changed.join(", ")}`
      : "route-tools: types up to date",
  );
} finally {
  await nitro.close();
}
