import { existsSync } from "node:fs";

import { $fetch, setup } from "@nuxt/test-utils/e2e";
import { join } from "pathe";
import { describe, expect, it } from "vitest";

import { FIXTURE_DIR, useNuxtOptions } from "./harness.ts";
import type { FixtureConfig } from "./harness.ts";

describe("an app built with the OpenAPI mode jit", async () => {
  const nuxtConfig: FixtureConfig = {
    routeTools: {
      openapi: {
        mode: "jit",
        route: "/docs.json",
        diagnostics: { "undocumented-route": "warning" },
        failOn: "warn",
      },
    },
  };
  await setup({ rootDir: FIXTURE_DIR, nuxtConfig });

  it("generates the document on request instead of prerendering it, on the OpenAPI options it passes to nitro", async () => {
    const { nitro } = useNuxtOptions();

    expect(existsSync(join(nitro.output!.dir!, "public/docs.json"))).toBe(false);
    expect(await $fetch("/docs.json")).toMatchObject({ info: { title: "Fixture" } });
    expect(nitro.routeTools).toEqual({
      openapi: {
        route: "/docs.json",
        mode: "jit",
        document: { info: { title: "Fixture", version: "2.0.0" } },
        diagnostics: { "undocumented-route": "warning" },
        failOn: "warn",
      },
      register: [{ route: "/api/catalog", handler: "#layers/catalog/server/reviews" }],
    });
  });
});
