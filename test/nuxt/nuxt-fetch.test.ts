import { describe, expect, it } from "vitest";

import { withoutHandlers } from "../../src/nuxt/nuxt-fetch.ts";

describe("withoutHandlers", () => {
  const entries = [
    createServerHandler("/module/runtime/jit.ts", { method: "get" }),
    createServerHandler("#route-tools/register/0"),
    createServerHandler("C:\\app\\server\\api\\items\\[id].ts"),
    createServerHandler("/app/server/api/items/[id].delete.ts", { method: "delete" }),
    createServerHandler("/app/server/middleware/auth.ts", { middleware: true }),
  ];
  const own = new Set(["/module/runtime/jit.ts", "#route-tools/register/0"]);

  it("drops the handlers of the module, which Nuxt cannot type", () => {
    expect(withoutHandlers(entries, { own, methodless: new Set() })).toEqual(entries.slice(2));
  });

  it("drops the files without a method suffix the ServerRoutes augmentation types", () => {
    const methodless = new Set(["C:/app/server/api/items/[id].ts"]);

    expect(withoutHandlers(entries, { own, methodless })).toEqual(entries.slice(3));
  });
});

function createServerHandler(
  handler: string,
  parts: { method?: string; middleware?: boolean } = {},
) {
  return { segments: [], route: "/x", handler, ...parts };
}
