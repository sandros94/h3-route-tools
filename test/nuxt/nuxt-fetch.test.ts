import { runWithNuxtContext } from "@nuxt/kit";
import type { Nuxt, NuxtTemplate } from "@nuxt/schema";
import { compileRoutes } from "fetchdts/compiler";
import { describe, expect, it } from "vitest";

import { renderRouteBranches, setupNuxtFetch, withoutHandlers } from "../../src/nuxt/nuxt-fetch.ts";

describe("setupNuxtFetch", () => {
  it.for([
    ["4.7.0", "@nuxt/nitro-v3-server"],
    ["5.0.0-alpha.0", "@nuxt/nitro-server"],
  ] as const)("uses the host Nuxt %s builder for plain handlers", ([version, builder]) => {
    const nuxt = {
      _version: version,
      options: { buildDir: "/app/.nuxt", build: { templates: [] }, vite: {} },
      hook: () => {},
    } as unknown as Nuxt;

    runWithNuxtContext(nuxt, () =>
      setupNuxtFetch(nuxt, { routes: () => [], records: () => [], from: "/app/.nuxt/route-tools" }),
    );
    const [template] = nuxt.options.build.templates as NuxtTemplate[];

    const source = template!.getContents!({} as never);
    expect(source).toContain(`from "${builder}/request-types"`);
    expect(source).not.toContain("RegisteredRoutes");
    expect(source).toContain("interface ServerRoutes extends Routes");
    expect(typeof source === "string" && source.includes('from "./branches"')).toBe(
      version === "5.0.0-alpha.0",
    );
  });
});

describe("renderRouteBranches", () => {
  it("combines the root keys emitted by Nuxt 5's route compiler, never the nested keys", () => {
    const { code } = compileRoutes(
      [
        {
          routes: [
            { segments: ["/api/items"] },
            { segments: [{ type: "dynamic" }] },
            { segments: [{ type: "wildcard" }] },
            { segments: [], metadata: { GET: { responseType: "string" } } },
          ],
        },
      ],
      { name: "GeneratedServerRoutes", moduleSpecifier: "#app/types" },
    );
    const source = renderRouteBranches(code);

    expect(source).toContain('"/api": Combined["/api"]');
    expect(source).not.toContain("/items");
    for (const key of ["DynamicParam", "WildcardParam", "Endpoint"]) {
      expect(source).toContain(`[${key}]: Combined[typeof ${key}]`);
    }
    expect(() => renderRouteBranches("export interface Other {}")).toThrow(/GeneratedServerRoutes/);
    expect(() =>
      renderRouteBranches("export interface GeneratedServerRoutes { [Other]: {} }"),
    ).toThrow(/Unexpected GeneratedServerRoutes property/);
  });
});

describe("withoutHandlers", () => {
  const own = new Set<string>();

  it("drops a file without a method suffix by its path with forward slashes", () => {
    const entries = [
      createServerHandler("C:\\app\\server\\api\\items\\[id].ts"),
      createServerHandler("C:\\app\\server\\api\\items\\[id].delete.ts", { method: "delete" }),
    ];
    const methodless = new Set(["C:/app/server/api/items/[id].ts"]);

    expect(withoutHandlers(entries, { own, methodless })).toEqual(entries.slice(1));
  });

  it("keeps a middleware or a method's entry of a file without a method suffix", () => {
    const methodless = new Set(["/app/server/api/items/[id].ts"]);
    const kept = [
      createServerHandler("/app/server/api/items/[id].ts", { middleware: true }),
      createServerHandler("/app/server/api/items/[id].ts", { method: "get" }),
    ];

    expect(withoutHandlers(kept, { own, methodless })).toEqual(kept);
  });
});

function createServerHandler(
  handler: string,
  parts: { method?: string; middleware?: boolean } = {},
) {
  return { segments: [], route: "/x", handler, ...parts };
}
