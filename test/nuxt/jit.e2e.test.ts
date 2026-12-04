import { existsSync } from "node:fs";
import { join } from "node:path";

import { $fetch, setup } from "@nuxt/test-utils/e2e";
import { describe, expect, it } from "vitest";

import { FIXTURE_DIR, useNuxtOptions } from "./harness.ts";
import type { FixtureConfig } from "./harness.ts";

describe("an app built with the OpenAPI mode jit", async () => {
  const nuxtConfig: FixtureConfig = { routeTools: { openapi: { mode: "jit" } } };
  await setup({ rootDir: FIXTURE_DIR, nuxtConfig });

  it("generates the document on request instead of prerendering it", async () => {
    const outputDir = useNuxtOptions().nitro.output!.dir!;

    expect(existsSync(join(outputDir, "public/_openapi.json"))).toBe(false);
    expect(await $fetch("/_openapi.json")).toMatchObject({ info: { title: "Fixture" } });
  });
});
