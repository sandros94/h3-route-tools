import { describe, expect, it } from "vitest";

import { keptServerRoutes } from "../../src/nuxt/nuxt-fetch.ts";

describe("keptServerRoutes", () => {
  const entry = (handler: string, extra: { method?: string; middleware?: boolean } = {}) => ({
    segments: [],
    route: "/x",
    handler,
    ...extra,
  });
  const entries = [
    entry("/module/runtime/jit.ts", { method: "get" }),
    entry("#route-tools/register/0"),
    entry("C:\\app\\server\\api\\items\\[id].ts"),
    entry("/app/server/api/items/[id].delete.ts", { method: "delete" }),
    entry("/app/server/middleware/auth.ts", { middleware: true }),
  ];
  const own = new Set(["/module/runtime/jit.ts", "#route-tools/register/0"]);

  it("drops the handlers of the module, which Nuxt cannot type", () => {
    expect(keptServerRoutes(entries, { own, methodless: new Set() })).toEqual(entries.slice(2));
  });

  it("drops the files without a method suffix the ServerRoutes augmentation types", () => {
    const methodless = new Set(["C:/app/server/api/items/[id].ts"]);
    expect(keptServerRoutes(entries, { own, methodless })).toEqual(entries.slice(3));
  });
});
