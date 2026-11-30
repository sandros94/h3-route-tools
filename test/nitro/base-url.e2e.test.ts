import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildFixture } from "./harness.ts";

describe("an app built under a base URL", async () => {
  const app = await buildFixture({ baseURL: "/base/" });

  it("serves the route files and the registered records under it", async () => {
    expect((await app.fetch("/base/notes")).status).toBe(200);
    expect(await app.fetch("/base/api/projects").then((res) => res.text())).toBe('[{"id":"web"}]');
  });

  it("documents the paths without the base URL, which the servers entry holds", async () => {
    const { publicDir } = app.nitro.options.output;
    const document = JSON.parse(await readFile(join(publicDir, "_openapi.json"), "utf8"));
    expect(document.servers).toEqual([{ url: "/base" }]);
    expect(Object.keys(document.paths)).toContain("/api/projects");
    expect(Object.keys(document.paths)).toContain("/notes");
  });
});
