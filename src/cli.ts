#!/usr/bin/env node
import { parseArgs } from "node:util";

/*
 * The h3-route-tools CLI.
 *
 *   h3-route-tools nitro prepare [dir]   writes the route types of the nitro app in `dir`
 *                                        (the current directory by default), as the
 *                                        `routeTools` options of its config ask
 *   h3-route-tools --help, -h            prints the usage
 */
import { resolve } from "pathe";

const USAGE = "Usage: h3-route-tools nitro prepare [dir]";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { help: { type: "boolean", short: "h" } },
});
const [scope, command, dir = "."] = positionals;

if (values.help) {
  console.log(USAGE);
  process.exit(0);
}

if (scope !== "nitro" || command !== "prepare") {
  console.error(USAGE);
  process.exit(1);
}

try {
  import.meta.resolve("nitro/builder");
} catch {
  console.error("h3-route-tools nitro prepare needs the `nitro` package: install it");
  process.exit(1);
}

const { createNitro } = await import("nitro/builder");
const { writeRouteTypes } = await import("h3-route-tools/nitro/internal");

const nitro = await createNitro({ rootDir: resolve(dir), dev: false });

try {
  const writtenFiles = await writeRouteTypes(nitro);
  console.log(
    writtenFiles.length > 0
      ? `route-tools: wrote ${writtenFiles.join(", ")}`
      : "route-tools: types up to date",
  );
} finally {
  await nitro.close();
}
