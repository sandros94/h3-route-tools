import type { Nitro } from "nitro/types";
import { describe, expect, it } from "vitest";

import { typedRoutes } from "../../src/nitro/index.ts";
import { documentHandlers } from "../../src/nitro/openapi.ts";
import { setupRegister } from "../../src/nitro/register.ts";
import { servedRoutes, toRoutePath } from "../../src/nitro/routes.ts";

describe("toRoutePath", () => {
  it("maps nitro filename params to rou3 keys", () => {
    expect(toRoutePath("/projects/:id")).toBe("/projects/:id");
    expect(toRoutePath("/files/:path(.*)")).toBe("/files/**:path");
    expect(toRoutePath("/api/**")).toBe("/api/**");
  });
});

describe("servedRoutes", () => {
  const nitro = (routes: { route: string; method: string; data: object | object[] }[]) =>
    ({
      options: {
        virtual: { "#virtual/handler": "" },
        renderer: { handler: "/nitro/renderer.mjs" },
      },
      routing: { routes: { routes } },
    }) as unknown as Nitro;

  it("reads the synced route table, leaving out internals, the renderer, virtual and prerender-only handlers", () => {
    const routes = servedRoutes(
      nitro([
        { route: "/notes", method: "get", data: { handler: "/app/notes.get.ts" } },
        { route: "/files/:path(.*)", method: "", data: { handler: "C:\\app\\files.ts" } },
        { route: "/_nitro/tasks", method: "", data: { handler: "/nitro/tasks.mjs" } },
        { route: "/virtual", method: "", data: { handler: "#virtual/handler" } },
        { route: "/seed", method: "", data: { handler: "/app/seed.ts", env: "prerender" } },
        { route: "/doc", method: "get", data: { handler: "/module/doc.ts" } },
        { route: "/**", method: "", data: { handler: "/nitro/renderer.mjs" } },
        { route: "/**", method: "", data: [{ handler: "/app/a.ts" }, { handler: "/app/b.ts" }] },
      ]),
      { exclude: ["/module/doc.ts"] },
    );
    expect(routes).toEqual([
      { route: "/notes", method: "GET", handler: "/app/notes.get.ts" },
      { route: "/files/**:path", method: "", handler: "C:/app/files.ts" },
      { route: "/**", method: "", handler: "/app/a.ts" },
      { route: "/**", method: "", handler: "/app/b.ts" },
    ]);
  });
});

describe("typedRoutes", () => {
  it("leaves out the handlers of registered records and of the OpenAPI document", () => {
    const registering = { options: { virtual: {}, handlers: [] } } as unknown as Nitro;
    setupRegister(registering, [
      {
        route: "/api",
        handler: "./lib/api.ts",
        specifier: "/app/lib/api.ts",
        module: "#route-tools/register/0",
      },
    ]);
    const routes = [
      ...registering.options.handlers.map(({ route, method, ...data }) => ({
        route,
        method: method ?? "",
        data,
      })),
      { route: "/_openapi.json", method: "get", data: { handler: documentHandlers().jit } },
      { route: "/_openapi.json", method: "get", data: { handler: documentHandlers().prerender } },
      { route: "/notes", method: "", data: { handler: "/app/notes.ts" } },
    ];
    const nitro = {
      options: registering.options,
      routing: { routes: { routes } },
    } as unknown as Nitro;
    expect(routes[0]?.route).toBe("/api/**");
    expect(typedRoutes(nitro)).toEqual([{ route: "/notes", method: "", handler: "/app/notes.ts" }]);
  });
});
