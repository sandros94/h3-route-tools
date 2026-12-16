import { readFile } from "node:fs/promises";

import { join } from "pathe";
import { describe, expect, it, vi } from "vitest";

import { resolveTypesFiles } from "../../src/nitro/typegen.ts";
import { findOpenAPIErrors, getOperationIds } from "../core/openapi/oas-validator.ts";
import {
  buildApp,
  buildFixture,
  createFixture,
  findGeneratorFiles,
  fixtureDir,
  readPrerenderedDocument,
} from "./harness.ts";

describe("routeTools", () => {
  describe("a built app", async () => {
    const nitro = await createFixture();
    const debug = vi.spyOn(nitro.logger, "debug");
    await buildApp(nitro);
    const logged = debug.mock.calls
      .flat()
      .filter((message) => String(message).startsWith("[route-tools]"));

    it("prerenders the document of the route files and records, leaving the generator out of the server", async () => {
      const document = await readPrerenderedDocument(nitro);

      expect(Object.keys(document)).toEqual(["openapi", "info", "paths", "components"]);
      expect(document.info).toEqual({
        title: "Fixture",
        version: "1.0.0",
        description: "The nitro module fixture",
      });
      expect(Object.keys(document.paths).sort()).toEqual([
        "/any",
        "/api/admin/decoded/{value}",
        "/api/items",
        "/api/projects",
        "/api/raw/{value}",
        "/c/search",
        "/c/{id}",
        "/d/search",
        "/d/{id}",
        "/f/{id}",
        "/files/{path}",
        "/get",
        "/headed",
        "/i",
        "/j",
        "/k",
        "/notes",
        "/notes/{id}",
      ]);
      expect(document.paths["/notes"].get.responses[200].content["application/json"]).toMatchObject(
        {
          schema: { type: "array" },
        },
      );
      expect(findOpenAPIErrors(document)).toEqual([]);
      expect(getOperationIds(document)).toEqual(["getNote", "updateNote"]);
      expect(await findGeneratorFiles(nitro.options.output.serverDir)).toEqual([]);
    });

    it("writes the route types and their checks into the build dir before the build, leaving out the handlers of the records", async () => {
      const { declarations, checks } = resolveTypesFiles({ buildDir: nitro.options.buildDir });

      const types = await readFile(declarations, "utf8");
      const checked = await readFile(checks, "utf8");

      expect(logged).toEqual([`[route-tools] wrote ${declarations}, ${checks}`]);
      expect(types).toContain('RegisteredRoutes<"/api", typeof import(');
      expect(types).not.toContain('"/api/**"');
      expect(checked).toMatch(/satisfies ParamsIssues<"\/notes\/:id", Module\d+>;/);
      expect(checked).toMatch(/satisfies RecordIssues<"\/api", "\.\/lib\/api\.ts", Module\d+>;/);
    });
  });

  describe("a built app with handlers of some environments only", async () => {
    const handler = join(fixtureDir, "server/routes/get.get.ts");
    const app = await buildFixture({
      preset: "node-server",
      handlers: [
        { route: "/production", handler, env: "node-server" },
        { route: "/prerendering", handler, env: ["dev", "prerender"] },
        { route: "/seed", handler, env: "prerender" },
      ],
    });

    it("prerenders the document of the routes the production server serves", async () => {
      const document = await readPrerenderedDocument(app.nitro);
      const served = await Promise.all(
        ["/production", "/prerendering", "/seed"].map(async (path) => {
          const response = await app.fetch(path);
          return [path, response.status, Object.hasOwn(document.paths, path)];
        }),
      );

      expect(served).toEqual([
        ["/production", 200, true],
        ["/prerendering", 404, false],
        ["/seed", 404, false],
      ]);
    });
  });
});
