import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { findOpenAPIErrors, getOperationIds } from "../openapi/oas-validator.ts";
import { buildFixture, generatorFiles } from "./harness.ts";

const admin = { headers: { authorization: "Bearer service-token" } };

async function served(response: Promise<Response>) {
  const res = await response;
  return [res.status, await res.text(), res.headers.get("x-middleware")];
}

describe("a built app", async () => {
  vi.stubEnv("NITRO_ADMIN_TOKEN", "service-token");
  const app = await buildFixture();
  const { buildDir, output } = app.nitro.options;

  it("serves the endpoints of its route files", async () => {
    expect(await app.fetch("/notes").then((res) => res.json())).toEqual([
      { id: 1, title: "groceries" },
    ]);
    const created = await app.fetch("/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "errands" }),
    });
    expect([created.status, await created.json()]).toEqual([201, { id: 2, title: "errands" }]);
    expect((await app.fetch("/notes/abc")).status).toBe(400);
    expect(await app.fetch("/files/a/b").then((res) => res.json())).toEqual({ path: "a/b" });
    expect(await app.fetch("/files").then((res) => res.json())).toEqual({ path: "" });
  });

  it("serves each registered record under its route, with the middleware of the record", async () => {
    expect(await served(app.fetch("/api/projects"))).toEqual([200, '[{"id":"web"}]', "api"]);
    expect(await served(app.fetch("/api/raw/a%20b"))).toEqual([200, "a%20b", "api"]);
    expect(await served(app.fetch("/api/admin/decoded/a%20b", admin))).toEqual([
      200,
      "a b",
      "api, admin",
    ]);
    expect((await app.fetch("/api/admin/decoded/a")).status).toBe(401);
    expect((await app.fetch("/projects")).status).toBe(404);
  });

  it("prerenders the document of the route files and records, leaving the generator out of the server", async () => {
    const document = JSON.parse(await readFile(join(output.publicDir, "_openapi.json"), "utf8"));
    expect(Object.keys(document)).toEqual(["openapi", "info", "paths", "components"]);
    expect(document.info).toEqual({
      title: "Fixture",
      version: "1.0.0",
      description: "The nitro module fixture",
    });
    expect(Object.keys(document.paths).sort()).toEqual([
      "/api/admin/decoded/{value}",
      "/api/projects",
      "/api/raw/{value}",
      "/files/{path}",
      "/notes",
      "/notes/{id}",
    ]);
    expect(document.paths["/notes"].get.responses[200].content["application/json"]).toMatchObject({
      schema: { type: "array" },
    });
    expect(findOpenAPIErrors(document)).toEqual([]);
    expect(getOperationIds(document)).toEqual(["getNote", "updateNote"]);
    expect(await generatorFiles(output.serverDir)).toEqual([]);
  });

  it("writes the route types and their checks into the build dir", async () => {
    const types = (file: string) => readFile(join(buildDir, "types", file), "utf8");
    expect(await types("route-tools.d.ts")).toContain('RegisteredRoutes<"/api", typeof import(');
    const checks = await types("route-tools.check.ts");
    expect(checks).toMatch(/satisfies ParamsIssues<"\/notes\/:id", Module\d+>;/);
    expect(checks).toMatch(/satisfies RecordIssues<"\/api", "\.\/lib\/api\.ts", Module\d+>;/);
  });
});
