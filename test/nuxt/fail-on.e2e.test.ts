import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildNuxt, loadNuxt } from "@nuxt/kit";
import { afterAll, describe, expect, it } from "vitest";

import { conflictingHandlers } from "../fixtures/conflicting-handlers/index.ts";

const rootDir = fileURLToPath(new URL("./fixtures/app", import.meta.url));
const buildDir = join(rootDir, ".nuxt/test", randomUUID());

afterAll(() => rm(buildDir, { recursive: true, force: true }));

describe("an app whose OpenAPI document has an error diagnostic", () => {
  it("fails the build, as failOn defaults to error", async () => {
    const nuxt = await loadNuxt({
      cwd: rootDir,
      overrides: {
        buildDir,
        nitro: { handlers: conflictingHandlers, output: { dir: join(buildDir, "output") } },
      },
    });
    try {
      await expect(buildNuxt(nuxt)).rejects.toThrow(
        "the OpenAPI document /_openapi.json has errors (routeTools.openapi.diagnostics.failOn: error)",
      );
    } finally {
      await nuxt.close();
    }
  });
});
