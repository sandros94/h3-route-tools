import { describe, expect, it } from "vitest";

import {
  legacyHandlers,
  rootRecord,
  shadowingHandlers,
} from "../fixtures/shadowing-handlers/index.ts";
import { buildFixture, readPrerenderedDocument, readTracedResponse } from "./harness.ts";

describe("routeTools", () => {
  describe("a built app with a route taking a path of a registered record", async () => {
    const app = await buildFixture({
      handlers: shadowingHandlers,
      routeTools: { openapi: { failOn: "never" } },
    });

    it("serves the path by that route for its methods, and by the record for the others", async () => {
      expect(await readTracedResponse(app.fetch("/api/projects"))).toEqual([200, "by id", null]);

      expect(
        (await app.fetch("/api/projects", { method: "HEAD" })).headers.get("x-middleware"),
      ).toBe(null);

      const post = await app.fetch("/api/projects", { method: "POST" });

      expect([post.status, post.headers.get("allow")]).toEqual([405, "GET, HEAD"]);
    });

    it("leaves the operation the record never serves out of the document", async () => {
      const document = await readPrerenderedDocument(app.nitro);

      expect(Object.keys(document.paths)).not.toContain("/api/projects");
      expect(Object.keys(document.paths)).toContain("/api/raw/{value}");
    });
  });

  describe("a built app with a route on the catch-all of a registered record", async () => {
    const app = await buildFixture({
      handlers: [
        { route: "/api/:path(.*)", method: "GET", handler: shadowingHandlers[0]!.handler },
      ],
      routeTools: { openapi: { failOn: "never" } },
    });

    it("serves every record path by that route, the bare prefix included", async () => {
      for (const path of ["/api", "/api/projects", "/api/raw/x"]) {
        expect(await readTracedResponse(app.fetch(path))).toEqual([200, "by id", null]);
      }
    });

    it("leaves every record operation that route serves out of the document", async () => {
      const document = await readPrerenderedDocument(app.nitro);

      expect(Object.keys(document.paths).filter((path) => path.startsWith("/api"))).toEqual([
        "/api/items",
      ]);
      expect(Object.keys(document.paths["/api/items"])).toEqual(["get", "post"]);
    });
  });

  describe("a built app with a record registered at the root next to a route on its catch-all", async () => {
    const app = await buildFixture({
      handlers: legacyHandlers,
      routeTools: { register: [{ route: "/", handler: rootRecord }] },
    });

    it("serves the record paths the route answers with a 404, and the record of an inner prefix its own", async () => {
      expect(await readTracedResponse(app.fetch("/hello"))).toEqual([200, "root hello", null]);
      expect(await readTracedResponse(app.fetch("/legacy/a"))).toEqual([200, "legacy", null]);
      expect(await readTracedResponse(app.fetch("/api/projects"))).toEqual([
        200,
        '[{"id":"web"}]',
        "api",
      ]);
      expect((await app.fetch("/api/hidden")).status).toBe(404);
    });

    it("leaves the record paths the inner record serves out of the document", async () => {
      const document = await readPrerenderedDocument(app.nitro);

      expect(Object.keys(document.paths)).toContain("/hello");
      expect(Object.keys(document.paths)).not.toContain("/api/hidden");
    });
  });
});
