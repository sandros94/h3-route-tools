import { buildNuxt, loadNuxt } from "@nuxt/kit";
import { join } from "pathe";
import { afterAll, describe, expect, it } from "vitest";

import { conflictingHandlers } from "../nitro/fixtures/conflicting-handlers/index.ts";
import { FIXTURE_DIR, createBuildDir, removeBuildDirs } from "./harness.ts";

describe("an app whose OpenAPI document has an error diagnostic", () => {
  afterAll(removeBuildDirs);

  it("fails the build, as failOn defaults to error", async () => {
    const buildDir = createBuildDir();
    const nuxt = await loadNuxt({
      cwd: FIXTURE_DIR,
      overrides: {
        buildDir,
        nitro: { handlers: conflictingHandlers, output: { dir: join(buildDir, "output") } },
      },
    });

    try {
      await expect(buildNuxt(nuxt)).rejects.toThrow(
        "the OpenAPI document /_openapi.json has errors (routeTools.openapi.failOn: error)",
      );
    } finally {
      await nuxt.close();
    }
  });
});
