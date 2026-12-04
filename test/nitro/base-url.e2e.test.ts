import { describe, expect, it } from "vitest";

import { buildFixture, readPrerenderedDocument } from "./harness.ts";

describe("routeTools", () => {
  describe("an app built under a base URL", async () => {
    const app = await buildFixture({ baseURL: "/base/" });

    it("serves the route files and the registered records under it", async () => {
      expect((await app.fetch("/base/notes")).status).toBe(200);
      expect(await app.fetch("/base/api/projects").then((res) => res.text())).toBe(
        '[{"id":"web"}]',
      );
    });

    it("documents the paths without the base URL, which the servers entry holds", async () => {
      const document = await readPrerenderedDocument(app.nitro);

      expect(document.servers).toEqual([{ url: "/base" }]);
      expect(Object.keys(document.paths)).toContain("/api/projects");
      expect(Object.keys(document.paths)).toContain("/notes");
    });
  });
});
