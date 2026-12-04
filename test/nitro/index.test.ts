import { describe, expect, it, vi } from "vitest";

import routeTools from "../../src/nitro/index.ts";
import * as nitroEntry from "../../src/nitro/index.ts";
import * as nitroInternal from "../../src/nitro/internal.ts";
import { resolveTypesFiles } from "../../src/nitro/typegen.ts";
import { createStubNitro } from "./stub.ts";

describe("routeTools", () => {
  it("writes the route types before each build and after each scan, logging the files it changed", async () => {
    const { nitro, hooks } = createStubNitro();
    const { declarations } = resolveTypesFiles({ buildDir: nitro.options.buildDir });
    const debug = vi.spyOn(nitro.logger, "debug");

    await routeTools.setup!(nitro);
    await hooks.get("build:before")!();
    await hooks.get("compiled")!();

    expect([...hooks.keys()]).toEqual(["build:before", "compiled"]);
    expect(debug.mock.calls).toEqual([[`[route-tools] wrote ${declarations}`]]);
  });

  it("writes no route types in nitro's prerenderer", async () => {
    const { nitro, hooks } = createStubNitro({ preset: "nitro-prerender" });

    await routeTools.setup!(nitro);

    expect([...hooks.keys()]).toEqual([]);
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
