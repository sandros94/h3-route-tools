#!/usr/bin/env node
/*
 * The h3-route-tools CLI.
 *
 *   h3-route-tools nitro prepare [dir]   writes the route types of the nitro app in `dir`
 *                                        (the current directory by default), as the
 *                                        `routeTools` options of its config ask
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";

const USAGE = "Usage: h3-route-tools nitro prepare [dir]";

const { positionals } = parseArgs({ allowPositionals: true });
const [scope, command, dir = "."] = positionals;

if (scope !== "nitro" || command !== "prepare") {
  console.error(USAGE);
  process.exit(1);
}

const { createNitro } = await import("nitro/builder");
const { writeRouteTypes } = await import("h3-route-tools/nitro");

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
