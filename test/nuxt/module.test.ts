import type { Nuxt } from "@nuxt/schema";
import { describe, expect, it } from "vitest";

import routeTools from "../../src/nuxt/index.ts";

const nuxt = ({ version, nitro }: { version: string; nitro: number }) =>
  ({
    _version: version,
    options: { _nitroMajor: nitro, experimental: {} },
    hooks: { addHooks: () => {} },
    callHook: async () => {},
  }) as unknown as Nuxt;

describe("h3-route-tools/nuxt", () => {
  it("is disabled on a Nuxt older than 4.7", async () => {
    expect(await routeTools.getMeta?.()).toMatchObject({ compatibility: { nuxt: ">=4.7.0" } });
    await expect(routeTools({}, nuxt({ version: "4.6.0", nitro: 3 }))).resolves.toBeUndefined();
  });

  it("refuses a Nuxt on nitro v2", async () => {
    await expect(routeTools({}, nuxt({ version: "4.7.0", nitro: 2 }))).rejects.toThrow(
      "h3-route-tools/nuxt needs Nuxt on nitro v3",
    );
  });
});
