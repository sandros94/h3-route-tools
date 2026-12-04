import { existsSync } from "node:fs";

import { describe, expect, it } from "vitest";

import * as nitroEntry from "../../src/nitro/index.ts";
import * as nitroInternal from "../../src/nitro/internal.ts";
import { resolveTypesFiles } from "../../src/nitro/typegen.ts";
import { createFixture } from "./harness.ts";

describe("routeTools", () => {
  describe("in nitro's prerenderer", async () => {
    const nitro = await createFixture({ preset: "nitro-prerender" });

    it("writes no route types", async () => {
      const { declarations } = resolveTypesFiles({ buildDir: nitro.options.buildDir });

      await nitro.hooks.callHook("build:before", nitro);
      await nitro.hooks.callHook("compiled", nitro);

      expect(existsSync(declarations)).toBe(false);
    });
  });
});

describe.each([
  ["resolveOptions", nitroEntry.resolveOptions, nitroInternal.resolveOptions],
  ["registeredRecords", nitroEntry.registeredRecords, nitroInternal.resolveRegisteredRecords],
  ["moduleType", nitroEntry.moduleType, nitroInternal.renderModuleType],
  ["renderChecks", nitroEntry.renderChecks, nitroInternal.renderChecks],
  ["renderDeclarations", nitroEntry.renderDeclarations, nitroInternal.renderDeclarations],
  ["renderRouteFiles", nitroEntry.renderRouteFiles, nitroInternal.renderRouteFiles],
  ["moduleHandlers", nitroEntry.moduleHandlers, nitroInternal.getModuleHandlers],
  ["typedRoutes", nitroEntry.typedRoutes, nitroInternal.getTypedRoutes],
  ["writeRouteTypes", nitroEntry.writeRouteTypes, nitroInternal.writeRouteTypes],
] as const)("%s", (_name, deprecated, internal) => {
  it("is the deprecated name of the internal function", () => {
    expect(deprecated).toBe(internal);
  });
});
