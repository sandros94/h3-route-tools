import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { NuxtConfig } from "@nuxt/schema";
import { $fetch, setup, useTestContext } from "@nuxt/test-utils/e2e";
import { describe, expect, it } from "vitest";

import type { ModuleOptions } from "../../src/nuxt/options.ts";

const nuxtConfig: NuxtConfig & { routeTools: ModuleOptions } = {
  routeTools: { openapi: { mode: "jit" } },
};

describe("an app built with the OpenAPI mode jit", async () => {
  await setup({ rootDir: fileURLToPath(new URL("./fixtures/app", import.meta.url)), nuxtConfig });

  it("generates the document on request instead of prerendering it", async () => {
    const output = useTestContext().nuxt!.options.nitro.output!.dir!;
    expect(existsSync(join(output, "public/_openapi.json"))).toBe(false);
    expect(await $fetch("/_openapi.json")).toMatchObject({ info: { title: "Fixture" } });
  });
});
