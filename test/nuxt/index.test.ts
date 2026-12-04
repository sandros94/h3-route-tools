import type { Nuxt } from "@nuxt/schema";
import { describe, expect, it } from "vitest";

import routeTools from "../../src/nuxt/index.ts";

describe("default", () => {
  it("is disabled on a Nuxt older than 4.7", async () => {
    const meta = await routeTools.getMeta?.();

    expect(meta).toMatchObject({ compatibility: { nuxt: ">=4.7.0" } });
    await expect(
      routeTools({}, createNuxt({ version: "4.6.0", nitroMajor: 3 })),
    ).resolves.toBeUndefined();
  });

  it("refuses a Nuxt on nitro v2", async () => {
    await expect(routeTools({}, createNuxt({ version: "4.7.0", nitroMajor: 2 }))).rejects.toThrow(
      "h3-route-tools/nuxt needs Nuxt on nitro v3",
    );
  });
});

/** A Nuxt stub carrying only what the module reads before its setup. */
function createNuxt({ version, nitroMajor }: { version: string; nitroMajor: number }): Nuxt {
  return {
    _version: version,
    options: { _nitroMajor: nitroMajor, experimental: {} },
    hooks: { addHooks: () => {} },
    callHook: async () => {},
  } as unknown as Nuxt;
}
