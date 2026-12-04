import type { Nitro } from "nitro/types";
import { describe, expect, it } from "vitest";

import { getServedRoutes } from "../../src/nitro/routes.ts";

describe("getServedRoutes", () => {
  it("reads the synced route table as nitro registers it, leaving out internals, the renderer, virtual and prerender-only handlers", () => {
    const nitro = createStubNitro(
      [
        { route: "/notes", method: "get", data: { handler: "/app/notes.get.ts" } },
        { route: "/files/:path(.*)", method: "", data: { handler: "C:\\app\\files.ts" } },
        { route: "/_nitro/tasks", method: "", data: { handler: "/nitro/tasks.mjs" } },
        { route: "/virtual", method: "", data: { handler: "#virtual/handler" } },
        { route: "/seed", method: "", data: { handler: "/app/seed.ts", env: "prerender" } },
        { route: "/doc", method: "get", data: { handler: "/module/doc.ts" } },
        { route: "/**", method: "", data: { handler: "/nitro/renderer.mjs" } },
        { route: "/**", method: "", data: [{ handler: "/app/a.ts" }, { handler: "/app/b.ts" }] },
      ],
      { renderer: { handler: "/nitro/renderer.mjs" } },
    );

    expect(getServedRoutes(nitro, { exclude: ["/module/doc.ts"] })).toEqual([
      { route: "/notes", method: "GET", handler: "/app/notes.get.ts" },
      { route: "/files/:path(.*)", method: "", handler: "C:/app/files.ts" },
      { route: "/**", method: "", handler: "/app/a.ts" },
      { route: "/**", method: "", handler: "/app/b.ts" },
    ]);
  });

  it("keeps a handler served in another environment than prerender too", () => {
    const nitro = createStubNitro([
      { route: "/dev", method: "", data: { handler: "/app/dev.ts", env: "dev" } },
      { route: "/both", method: "", data: { handler: "/app/both.ts", env: ["dev", "prerender"] } },
      { route: "/seed", method: "", data: { handler: "/app/seed.ts", env: ["prerender"] } },
    ]);

    expect(getServedRoutes(nitro)).toEqual([
      { route: "/dev", method: "", handler: "/app/dev.ts" },
      { route: "/both", method: "", handler: "/app/both.ts" },
    ]);
  });

  it("serves a route without a leading slash or a method under its path for every method", () => {
    const nitro = createStubNitro([{ route: "notes", data: { handler: "/app/notes.ts" } }]);

    expect(getServedRoutes(nitro)).toEqual([
      { route: "/notes", method: "", handler: "/app/notes.ts" },
    ]);
  });
});

/** Creates a nitro stub whose synced route table holds `routes`, under `options`. */
function createStubNitro(
  routes: { route: string; method?: string; data: object }[],
  options: { renderer?: { handler: string } } = {},
): Nitro {
  return {
    options: { virtual: { "#virtual/handler": "" }, ...options },
    routing: { routes: { routes } },
  } as unknown as Nitro;
}
