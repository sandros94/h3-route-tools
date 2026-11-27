import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { registerHandler, registerRoute, resolveRecords } from "../../src/nitro/register.ts";
import type { RegisteredRecord } from "../../src/nitro/register.ts";
import { loadEntries } from "../../src/nitro/runtime/document.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const fixtures = join(root, "test/nitro/fixtures");
const temp = join(root, "test/nitro/.temp");

afterAll(() => rmSync(temp, { recursive: true, force: true }));

describe("resolveRecords", () => {
  const resolveAt = (handler: string) =>
    resolveRecords([{ route: "/api", handler }], {
      rootDir: root,
      alias: { "#fixtures": fixtures },
    })[0];

  it("resolves paths against the root dir, extensions and aliases included", () => {
    const specifier = join(fixtures, "record.ts");
    expect(resolveAt("./test/nitro/fixtures/record.ts")).toEqual({
      route: "/api",
      handler: "./test/nitro/fixtures/record.ts",
      specifier,
      module: "#route-tools/register/0",
    });
    expect(resolveAt("./test/nitro/fixtures/record")?.specifier).toBe(specifier);
    expect(resolveAt(specifier)?.specifier).toBe(specifier);
    expect(resolveAt("#fixtures/record.ts")?.specifier).toBe(specifier);
  });

  it("keeps a package specifier that resolves from the root dir", () => {
    expect(resolveAt("h3-route-tools")?.specifier).toBe("h3-route-tools");
  });

  it("refuses a handler that does not resolve", () => {
    expect(() => resolveAt("./test/nitro/fixtures/nope.ts")).toThrow(
      `routeTools.register[0].handler: './test/nitro/fixtures/nope.ts' does not resolve from ${root}`,
    );
    expect(() => resolveAt("test/nitro/fixtures/record.ts")).toThrow(
      `routeTools.register[0].handler: 'test/nitro/fixtures/record.ts' does not resolve from ${root}: write a path as ./test/nitro/fixtures/record.ts`,
    );
  });
});

describe("registerRoute", () => {
  it("serves every path under the prefix", () => {
    expect(registerRoute({ route: "/api" })).toBe("/api/**");
    expect(registerRoute({ route: "/" })).toBe("/**");
  });
});

describe("registerHandler", () => {
  const load = async (handler: string, { name, base = "/" }: { name: string; base?: string }) => {
    const record: RegisteredRecord = {
      route: "/api",
      handler: `./test/nitro/fixtures/${handler}`,
      specifier: join(fixtures, handler),
      module: "#route-tools/register/0",
    };
    mkdirSync(temp, { recursive: true });
    const file = join(temp, `${name}.mjs`);
    writeFileSync(file, registerHandler(record, { base }));
    return () => import(/* @vite-ignore */ file);
  };

  it("serves the record under the prefix with its middleware and decodeParams", async () => {
    const { default: app } = await (await load("record.ts", { name: "record" }))();
    const get = async (path: string) => {
      const res = await app.request(path);
      return [res.status, await res.text(), res.headers.get("x-middleware")];
    };
    expect(await get("/api")).toEqual([200, "root", "record"]);
    expect(await get("/api/raw/a%20b")).toEqual([200, "a%20b", "record"]);
    expect(await get("/api/admin/decoded/a%20b")).toEqual([200, "a b", "record, admin"]);
    expect((await get("/raw/a"))[0]).toBe(404);
  });

  it("serves the record under nitro's base URL", async () => {
    const { default: app } = await (await load("record.ts", { name: "base", base: "/base/" }))();
    const get = async (path: string) => {
      const res = await app.request(path);
      return [res.status, await res.text()];
    };
    expect(await get("/base/api")).toEqual([200, "root"]);
    expect(await get("/base/api/admin/decoded/a%20b")).toEqual([200, "a b"]);
    expect((await get("/api"))[0]).toBe(404);
  });

  it("documents the record under the prefix and reports a module that is not a record", async () => {
    const document = async (handler: string, { name }: { name: string }) => {
      const loaded = await load(handler, { name, base: "/base/" });
      return async () => ({ default: (await loaded()).app });
    };
    const { entries, failures } = await loadEntries([
      { route: "/api/**", method: "", load: await document("record.ts", { name: "doc" }) },
      { route: "/plain/**", method: "", load: await document("not-record.ts", { name: "plain" }) },
    ]);
    expect(entries.map(({ route, method }) => `${method || "*"} ${route}`)).toEqual([
      "* /api",
      "* /api/raw/:value",
      "* /api/admin/decoded/:value",
    ]);
    expect(failures).toEqual([
      {
        route: "/plain/**",
        method: "",
        message:
          "routeTools.register '/api': the default export of './test/nitro/fixtures/not-record.ts' is not a defineEndpoints record",
      },
    ]);
  });
});
