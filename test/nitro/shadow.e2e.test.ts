import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { shadowingHandlers } from "../fixtures/shadowing-handlers/index.ts";
import { buildFixture } from "./harness.ts";

describe("a built app with a route taking a path of a registered record", async () => {
  const app = await buildFixture({
    handlers: shadowingHandlers,
    routeTools: { openapi: { failOn: "never" } },
  });

  it("serves the path by that route for its methods, and by the record for the others", async () => {
    const get = await app.fetch("/api/projects");
    expect([get.status, await get.text(), get.headers.get("x-middleware")]).toEqual([
      200,
      "by id",
      null,
    ]);
    const head = await app.fetch("/api/projects", { method: "HEAD" });
    expect(head.headers.get("x-middleware")).toBe(null);
    const post = await app.fetch("/api/projects", { method: "POST" });
    expect([post.status, post.headers.get("allow")]).toEqual([405, "GET, HEAD"]);
  });

  it("leaves the operation the record never serves out of the document", async () => {
    const { output } = app.nitro.options;
    const document = JSON.parse(await readFile(join(output.publicDir, "_openapi.json"), "utf8"));
    expect(Object.keys(document.paths)).not.toContain("/api/projects");
    expect(Object.keys(document.paths)).toContain("/api/raw/{value}");
  });
});

describe("a built app with a route on the catch-all of a registered record", async () => {
  const handler = shadowingHandlers[0]!.handler;
  const app = await buildFixture({
    handlers: [{ route: "/api/:path(.*)", method: "GET", handler }],
    routeTools: { openapi: { failOn: "never" } },
  });

  it("serves every record path by that route, the bare prefix included", async () => {
    for (const path of ["/api", "/api/projects", "/api/raw/x"]) {
      const get = await app.fetch(path);
      expect([get.status, await get.text(), get.headers.get("x-middleware")]).toEqual([
        200,
        "by id",
        null,
      ]);
    }
  });

  it("leaves every record operation out of the document", async () => {
    const { output } = app.nitro.options;
    const document = JSON.parse(await readFile(join(output.publicDir, "_openapi.json"), "utf8"));
    expect(Object.keys(document.paths).filter((path) => path.startsWith("/api"))).toEqual([]);
  });
});
