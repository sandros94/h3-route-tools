import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import type { Nuxt } from "@nuxt/schema";
import { describe, expect, it } from "vitest";

import { extractInputSchemas } from "../../src/nuxt/schemas/extract.ts";
import type { SchemaImport } from "../../src/nuxt/schemas/extract.ts";
import { generateClientSchemas } from "../../src/nuxt/schemas/index.ts";
import type { Generation } from "../../src/nuxt/schemas/index.ts";
import { createSchemaMacro } from "../../src/nuxt/schemas/macro.ts";
import type { RouteSchemas } from "../../src/nuxt/schemas/macro.ts";
import {
  getRefusedSchemas,
  renderRouteModule,
  renderSchemaModule,
} from "../../src/nuxt/schemas/render.ts";

/** Resolves as the module does: as written, a relative source made absolute. */
function resolve({ source }: SchemaImport): string {
  return source.startsWith(".") ? join(dirname("/app/server/api/x.ts"), source) : source;
}

/** Renders the module of `path`, the route by default. */
function render(
  code: string,
  {
    route = "/api/x",
    record = false,
    path = route,
  }: { route?: string; record?: boolean; path?: string } = {},
) {
  const extraction = extractInputSchemas(code, "/app/server/api/x.ts", { route, record });
  const rendered = renderSchemaModule(extraction, { path, code, file: "server/api/x.ts", resolve });
  const refused = getRefusedSchemas(extraction);
  return { extraction, ...rendered, refused, reasons: refused.map(({ reason }) => reason) };
}

async function evaluate(code: string) {
  const dir = mkdtempSync(join(tmpdir(), "route-tools-schemas-"));
  const file = join(dir, "schemas.ts");
  let resolved = code;
  for (const library of ["zod", "valibot", "arktype"]) {
    const specifier = JSON.stringify(import.meta.resolve(library));
    resolved = resolved.replaceAll(`from "${library}"`, `from ${specifier}`);
  }
  writeFileSync(file, resolved);
  return (await import(file)).default;
}

describe("extractInputSchemas and renderSchemaModule", () => {
  it("keeps the input schemas and what they reference, never the handler or the responses", () => {
    const { code, refused } = render(`
      import { z } from "zod";
      import { useDatabase } from "nitro/database";
      const Title = z.string().min(1);
      const db = useDatabase();
      export default defineEndpoint({
        method: "POST",
        validate: { params: z.object({ id: z.string() }), body: z.object({ title: Title }), response: z.object({ ok: z.boolean() }) },
        handler: async () => { await db.sql\`SELECT 1\`; return { ok: true }; },
      });
    `);
    expect(refused).toEqual([]);
    expect(code).toContain('import { z } from "zod";');
    expect(code).toContain("const Title = z.string().min(1);");
    expect(code).toContain('  "POST": { params: __schema0, ...__schema1 },');
    expect(code).not.toMatch(/useDatabase|SELECT|\bdb\b|response|ok:/);
  });

  it("keeps a value and a type of the same name apart", async () => {
    const { code } = render(`
      import { z } from "zod";
      const Body = z.object({ title: z.string() });
      type Body = z.infer<typeof Body>;
      export default defineEndpoint({ method: "POST", validate: { body: Body }, handler: () => null });
    `);
    expect(code).toContain("const Body = z.object({ title: z.string() });");
    expect(code).not.toContain("type Body");
    const schemas = await evaluate(code);
    const body = schemas.POST.body["application/json"];
    expect(await body["~standard"].validate({ title: "a" })).toEqual({ value: { title: "a" } });
  });

  it("follows references in type assertions, instantiations, defaults, enums and function signatures", () => {
    const { code, refused } = render(`
      import { z } from "zod";
      import type { Base } from "~~/shared/types";
      import { cfg, Fallback } from "~~/shared/config";
      const Title = z.string();
      const make = <T,>(value: T) => z.custom<T>(() => value !== undefined);
      const custom = make<Base>;
      const { Limit = Fallback } = cfg;
      enum Level { Low = Limit }
      function shape(input: Base): z.ZodType<Base> { return z.custom<Base>(() => input !== undefined); }
      export default defineEndpoint({
        method: "POST",
        validate: { query: z.object({ a: <any>Title, b: custom({} as Base), level: z.enum(Level) }), headers: shape({} as Base) },
        handler: () => null,
      });
    `);
    expect(refused).toEqual([]);
    for (const line of [
      'import type { Base } from "~~/shared/types";',
      'import { Fallback, cfg } from "~~/shared/config";',
      "const Title = z.string();",
      "const make = <T,>(value: T)",
      "const custom = make<Base>;",
      "const { Limit = Fallback } = cfg;",
      "enum Level { Low = Limit }",
      "function shape(input: Base)",
    ]) {
      expect(code).toContain(line);
    }
  });

  it("emits each declarator on its own, leaving out its neighbours", () => {
    const { code } = render(`
      import { z } from "zod";
      const Title = z.string(), apiKey = "sk-live-123";
      export default defineEndpoint({ method: "POST", validate: { body: z.object({ title: Title }) }, handler: () => apiKey });
    `);
    expect(code).toContain("const Title = z.string();");
    expect(code).not.toContain("sk-live-123");
  });

  it("leaves out the top-level side effects of the file, such as a global schema setup", () => {
    const { code } = render(`
      import "@valibot/i18n/de";
      import * as v from "valibot";
      v.setGlobalConfig({ lang: "de" });
      export default defineEndpoint({ method: "POST", validate: { body: v.object({ title: v.string() }) }, handler: () => null });
    `);
    expect(code).toContain('import * as v from "valibot";');
    expect(code).not.toMatch(/@valibot\/i18n|setGlobalConfig/);
  });

  it("refuses what the extraction cannot follow, with its reason", () => {
    const reasons = (validate: string, preamble = "") =>
      render(`
        import { z } from "zod";
        ${preamble}
        export default defineEndpoint({ method: "POST", validate: ${validate}, handler: () => null });
      `).reasons;
    expect(
      reasons("{ body: Remote }", "const Remote = z.object({ id: await fetchSchema() });"),
    ).toEqual(["it awaits at the top level"]);
    expect(reasons("{ body: z.instanceof(Shape) }", "class Shape {}")).toEqual([
      "`Shape` is a class the extraction cannot follow",
    ]);
    expect(reasons("{ body: z.lazy(() => import('./other')) }")).toEqual([
      "it imports with `import()`",
    ]);
    expect(reasons("{ body: z.custom<import('./types').Query>() }")).toEqual([
      "it imports with `import()`",
    ]);
    expect(reasons("{ body: Body }", "let Body = z.object({});\nBody = Body.strict();")).toEqual([
      "`Body` is reassigned at the top level",
    ]);
    expect(
      reasons("{ body: Body }", "let Body = z.object({});\nfor (Body of [z.string()]);"),
    ).toEqual(["`Body` is reassigned at the top level"]);
    expect(
      reasons("{ body: Body }", "const Body = z.object({});\nfor (const Body of [z.string()]);"),
    ).toEqual([]);
    expect(reasons("validate", 'import { validate } from "~~/shared/validate";')).toEqual(
      Array(4).fill("`validate` is not an object literal"),
    );
    expect(reasons("{ ...shared }", "const shared = {};")[0]).toBe(
      "`validate` has a spread or a computed key",
    );
  });

  it("keeps a name the file neither imports nor declares, which dev checks where it runs", async () => {
    const { code, refused } = render(`
      import { z } from "zod";
      export default defineEndpoint({ method: "POST", validate: { query: z.object({ at: z.date().max(new Date()) }), body: z.enum(products) }, handler: () => null });
    `);
    expect(refused).toEqual([]);
    expect(code).toContain("z.enum(products)");
    expect(code).toContain(
      'if (import.meta.dev && typeof products === "undefined") console.warn("useEndpointSchemas: `products`, used in server/api/x.ts, is not available in the app. If you need it in both the app and the server, move it to `shared/utils/`.");',
    );
    expect(code).toContain('if (import.meta.dev && typeof Date === "undefined")');
    // Without a global the module throws where it runs, as any code using it would
    await expect(evaluate(code)).rejects.toThrow("products is not defined");
  });

  it("imports what a schema needs as written, for Vite and Nuxt to resolve and protect as app code", () => {
    const { code, refused } = render(`
      import { z } from "zod";
      import { requireUserSession } from "~~/server/utils/session";
      import { randomUUID } from "node:crypto";
      import { Slug } from "../../shared/slug";
      const Signed = z.string().refine(async (token) => Boolean(await requireUserSession(token)));
      export default defineEndpoint({
        method: "POST",
        validate: { query: z.object({ id: z.string().default(() => randomUUID()) }), body: { "application/json": z.object({ slug: Slug }), "application/x-signed": Signed } },
        handler: () => null,
      });
    `);
    expect(refused).toEqual([]);
    expect(code).toContain('import { requireUserSession } from "~~/server/utils/session";');
    expect(code).toContain('import { randomUUID } from "node:crypto";');
    expect(code).toContain('import { Slug } from "/app/shared/slug";');
  });

  it("names its own bindings apart from the file's", async () => {
    const { code } = render(`
      import { z } from "zod";
      const schema0 = z.object({ q: z.string() });
      const __schema0 = z.object({ title: z.string() });
      export default defineEndpoint({ method: "POST", validate: { query: schema0, body: __schema0 }, handler: () => null });
    `);
    const schemas = await evaluate(code);
    expect(Object.keys(schemas.POST)).toEqual(["query", "body", "json"]);
  });

  it("layers the shared schemas of a multi-method endpoint under each method, the own ones first, and keeps them under ALL", async () => {
    const { code } = render(`
      import { z } from "zod";
      export default defineEndpoint({
        validate: { params: z.object({ id: z.string() }), query: z.object({ q: z.string() }) },
        get: { handler: () => null },
        patch: { validate: { query: z.object({ dry: z.boolean() }), body: z.object({ title: z.string() }) }, handler: () => null },
      });
    `);
    expect(code).toContain("(z.object({ dry: z.boolean() })) ?? (z.object({ q: z.string() }))");
    const schemas = await evaluate(code);
    expect(Object.keys(schemas)).toEqual(["ALL", "GET", "PATCH"]);
    expect(Object.keys(schemas.ALL)).toEqual(["params", "query"]);
    expect(Object.keys(schemas.GET)).toEqual(["params", "query"]);
    expect(Object.keys(schemas.PATCH)).toEqual(["params", "query", "body", "json"]);
  });

  it("reads an object a top-level const binds as if written inline, keeping its other keys out", async () => {
    const { code } = render(`
      import { z } from "zod";
      import { audit } from "~~/server/utils/audit";
      const validate = { query: z.object({ q: z.string() }), response: { 200: z.object({ rating: z.number() }) }, onError: () => audit() };
      const post = { validate: { body: z.object({ title: z.string() }) }, handler: () => null };
      const endpoint = { validate, post };
      export default defineEndpoint(endpoint);
    `);
    expect(code).not.toMatch(/rating|audit/);
    const schemas = await evaluate(code);
    expect(Object.keys(schemas.POST)).toEqual(["query", "body", "json"]);
  });

  it("refuses a method's own query, headers and body when its validate cannot be read", () => {
    const { extraction } = render(`
      import { z } from "zod";
      import { patchValidate } from "~~/shared/validate";
      export default defineEndpoint({
        validate: { params: z.object({ id: z.string() }), query: z.object({ q: z.string() }) },
        patch: { validate: patchValidate, handler: () => null },
      });
    `);
    const [, patch] = extraction.operations;
    expect(patch!.slots.map(({ part, refused }) => [part, refused])).toEqual([
      ["params", undefined],
      ["query", "`patch.validate` is not an object literal"],
      ["headers", "`patch.validate` is not an object literal"],
      ["body", "`patch.validate` is not an object literal"],
    ]);
  });

  it("tells a body schema from a body map at runtime, as the endpoint does", async () => {
    const { code } = render(`
      import { z } from "zod";
      const bodies = { "application/json": z.object({ a: z.string() }), "text/plain": z.string() };
      export default defineEndpoint({
        put: { validate: { body: bodies }, handler: () => null },
        post: { validate: { body: z.object({ b: z.string() }) }, handler: () => null },
      });
    `);
    const schemas = await evaluate(code);
    expect(Object.keys(schemas.PUT.body)).toEqual(["application/json", "text/plain"]);
    expect(Object.keys(schemas.POST.body)).toEqual(["application/json"]);
  });

  it("refuses a whole body map with a spread", () => {
    expect(
      render(`
        import { z } from "zod";
        export default defineEndpoint({ method: "POST", validate: { body: { "application/json": z.string(), ...more } }, handler: () => null });
      `).reasons,
    ).toEqual(["`body` has a spread or a computed key"]);
  });

  it("mounts a record's endpoints at their full paths, as the router does", () => {
    const { extraction } = render(
      `
      import { z } from "zod";
      const item = defineEndpoint({ validate: { params: z.object({ id: z.string() }) }, get: { handler: () => null } });
      export default defineEndpoints({
        "/items/:id": item,
        "/admin": defineEndpoints({ "/": defineEndpoint({ method: "GET", handler: () => null }) }),
        "/v1/": defineEndpoints({ "/x": defineEndpoint({ method: "GET", handler: () => null }) }),
      });
    `,
      { route: "/api", record: true },
    );
    expect(extraction.operations.map(({ path, method }) => `${method} ${path}`)).toEqual([
      "ALL /api/items/:id",
      "GET /api/items/:id",
      "GET /api/admin",
      "GET /api/v1/x",
    ]);
  });

  it("renders a path of a record with only its own operations and what they need", async () => {
    const source = `
      import { z } from "zod";
      import { Secret } from "~~/server/utils/admin";
      const Id = z.string();
      export default defineEndpoints({
        "/public/:id": defineEndpoint({ method: "GET", validate: { params: z.object({ id: Id }) }, handler: () => null }),
        "/admin/:id": defineEndpoint({ method: "POST", validate: { params: z.object({ id: Id }), body: Secret.extend({ key: secretKey }) }, handler: () => null }),
      });
    `;
    const { code, globals } = render(source, {
      route: "/api",
      record: true,
      path: "/api/public/:id",
    });
    expect(code).not.toMatch(/Secret|secretKey|POST/);
    expect(globals).toEqual(new Map());
    expect(Object.keys(await evaluate(code))).toEqual(["GET"]);
    const admin = render(source, { route: "/api", record: true, path: "/api/admin/:id" });
    expect(admin.code).toContain('import { Secret } from "~~/server/utils/admin";');
    expect([...admin.globals.keys()]).toEqual(["secretKey"]);
  });

  it("tells an unread endpoint of a record, at its path, from an unread record, mounted over its paths", () => {
    const unread = (code: string) =>
      render(`import { item, admin, definition } from "~~/shared/endpoints";\n${code}`, {
        route: "/api",
        record: true,
      }).extraction.unread;
    expect(
      unread(`
      export default defineEndpoints({
        "/items": defineEndpoint(definition),
        "/users/": admin,
        "/v1": defineEndpoints(item),
      });
    `),
    ).toEqual([
      {
        path: "/api/items",
        reason: "the endpoint definition is not an object literal",
        at: expect.any(Number),
      },
      {
        path: "/api/users",
        record: true,
        reason: "`/users/` is not a `defineEndpoint` or `defineEndpoints` call of this file",
        at: expect.any(Number),
      },
      {
        path: "/api/v1",
        record: true,
        reason: "the record is not an object literal",
        at: expect.any(Number),
      },
    ]);
    expect(unread("export default admin;")).toEqual([
      {
        path: "/api",
        record: true,
        reason: "the default export is not a `defineEndpoints` call of this file",
        at: expect.any(Number),
      },
    ]);
  });

  it("points each schema and endpoint it cannot read at its place in the file", () => {
    const at = (code: string, offsets: readonly number[]) =>
      offsets.map((offset) => code.slice(offset).split(/[,\n]/)[0]);
    const record = `import { item, admin } from "~~/shared/endpoints";
export default defineEndpoints({
  "/items": defineEndpoint(item),
  "/users/": admin,
});
`;
    expect(
      at(
        record,
        render(record, { route: "/api", record: true }).extraction.unread.map((item) => item.at),
      ),
    ).toEqual(["item)", "admin"]);
    const endpoint = `import { patchValidate } from "~~/shared/validate";
let Body = z.object({});
Body = z.object({ id: z.string() });
export default defineEndpoint({
  validate: { query: patchValidate, body: Body },
  handler: () => null,
});
`;
    const { refused } = render(endpoint);
    expect(
      at(
        endpoint,
        refused.map((item) => item.at),
      ),
    ).toEqual(["Body }"]);
  });

  it("reads `typeof` of a value's member and of a type-only import as the value and the import", () => {
    const { code, refused } = render(`
      import { z } from "zod";
      import type { Shape } from "~~/shared/shape";
      const cfg = { inner: { a: 1 } };
      export default defineEndpoint({ method: "POST", validate: { body: z.custom<typeof cfg.inner & typeof Shape>() }, handler: () => null });
    `);
    expect(refused).toEqual([]);
    expect(code).toContain("const cfg = { inner: { a: 1 } };");
    expect(code).toContain('import type { Shape } from "~~/shared/shape";');
  });

  it("keeps every declaration of a merged interface and an overloaded function", () => {
    const { code, refused } = render(`
      import { z } from "zod";
      interface Meta { a: string }
      interface Meta { b: string }
      function make(value: string): z.ZodString;
      function make(value: number): z.ZodNumber;
      function make(value: unknown) { return typeof value === "string" ? z.string() : z.number(); }
      export default defineEndpoint({ method: "POST", validate: { query: z.custom<Meta>(), body: make("") }, handler: () => null });
    `);
    expect(refused).toEqual([]);
    expect(code).toContain("interface Meta { a: string }");
    expect(code).toContain("interface Meta { b: string }");
    expect(code.match(/function make/g)).toHaveLength(3);
  });

  it("drops an undefined media type and quotes a string-named import", () => {
    const { code } = render(`
      import { "a-b" as Ab } from "~~/shared/odd";
      export default defineEndpoint({ method: "POST", validate: { body: { "application/json": Ab, "text/plain": undefined } }, handler: () => null });
    `);
    expect(code).toContain('import { "a-b" as Ab } from "~~/shared/odd";');
    expect(code).not.toContain("text/plain");
  });

  it("reads method keys as own keys only", () => {
    const { extraction } = render(`
      export default defineEndpoint({ toString: {}, get: { handler: () => null } });
    `);
    expect(extraction.operations.map(({ method }) => method)).toEqual(["GET"]);
  });

  it("checks no constant of the global object and no name the file reads with `typeof`", () => {
    const { code, globals } = render(`
      import { z } from "zod";
      const Tz = typeof Intl === "undefined" ? z.string() : z.enum(Intl.supportedValuesOf("timeZone"));
      export default defineEndpoint({ method: "GET", validate: { query: z.object({ tz: Tz, n: z.number().max(Infinity), q: z.string().transform((t) => (t === "" ? undefined : t)) }) }, handler: () => null });
    `);
    expect([...globals.keys()]).toEqual([]);
    expect(code).not.toContain("console.warn");
  });

  it("reads an import of defineEndpoint or defineEndpoints under another name", () => {
    const record = render(
      `
      import { defineEndpoint as endpoint, defineEndpoints as endpoints } from "h3-route-tools";
      import { z } from "zod";
      export default endpoints({ "/x": endpoint({ method: "GET", validate: { query: z.object({ q: z.string() }) }, handler: () => null }) });
    `,
      { route: "/api", record: true },
    );
    expect(record.extraction.unread).toEqual([]);
    expect(record.extraction.operations.map(({ path, method }) => `${method} ${path}`)).toEqual([
      "GET /api/x",
    ]);
  });

  it("reads the last of a repeated key, as the object literal holds at runtime", async () => {
    const { extraction, code } = render(`
      import { z } from "zod";
      export default defineEndpoint({
        validate: { query: z.object({ a: z.string() }), query: z.object({ b: z.string() }) },
        get: { handler: () => null },
        get: { validate: { body: z.object({ c: z.string() }) }, handler: () => null },
      });
    `);
    expect(extraction.operations.map(({ method }) => method)).toEqual(["ALL", "GET"]);
    expect(code).not.toContain("a: z.string()");
    expect(Object.keys((await evaluate(code)).GET)).toEqual(["query", "body", "json"]);
  });
});

describe("body shortcuts", () => {
  it("gives a bare schema as json, the very schema body holds under application/json", async () => {
    const { code } = render(`
      import { z } from "zod";
      export default defineEndpoint({ method: "POST", validate: { body: z.object({ title: z.string() }) }, handler: () => null });
    `);
    const { POST } = await evaluate(code);
    expect(Object.keys(POST)).toEqual(["body", "json"]);
    expect(POST.json).toBe(POST.body["application/json"]);
  });

  it("keeps each library's schema as it is: an ArkType type callable, a valibot schema with its internals", async () => {
    const { code } = render(`
      import { type } from "arktype";
      import * as v from "valibot";
      export default defineEndpoint({
        post: { validate: { body: type({ title: "string" }) }, handler: () => null },
        put: { validate: { body: v.object({ title: v.string() }) }, handler: () => null },
      });
    `);
    const { POST, PUT } = await evaluate(code);
    expect(POST.json({ title: "a" })).toEqual({ title: "a" });
    expect(PUT.json.kind).toBe("schema");
    expect(PUT.json).toBe(PUT.body["application/json"]);
  });

  it("picks for each the schema the server validates a JSON, FormData or string body with", async () => {
    const { code } = render(`
      import { z } from "zod";
      export default defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/json": z.object({ title: z.string() }),
            "multipart/form-data": z.object({ file: z.file() }),
            "text/plain": z.string(),
            "application/x-www-form-urlencoded": z.object({ title: z.string() }),
          },
        },
        handler: () => null,
      });
    `);
    const { POST } = await evaluate(code);
    expect(POST.json).toBe(POST.body["application/json"]);
    expect(POST.formData).toBe(POST.body["multipart/form-data"]);
    expect(POST.text).toBe(POST.body["text/plain"]);
  });

  it("picks the most specific declared range, as the server does", async () => {
    const { code } = render(`
      import { z } from "zod";
      export default defineEndpoint({
        method: "POST",
        validate: { body: { "*/*": z.string(), "application/*": z.unknown(), "application/merge-patch+json": z.object({}) } },
        handler: () => null,
      });
    `);
    const { POST } = await evaluate(code);
    expect(POST.json).toBe(POST.body["application/*"]);
    expect(POST.formData).toBe(POST.body["*/*"]);
    expect(POST.text).toBe(POST.body["*/*"]);
  });

  it("leaves out a shortcut whose body the server answers with 415", async () => {
    const { code } = render(`
      import { z } from "zod";
      export default defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/merge-patch+json": z.object({}),
            "application/x-www-form-urlencoded": z.object({}),
            "text/csv": z.string(),
          },
        },
        handler: () => null,
      });
    `);
    expect(Object.keys((await evaluate(code)).POST)).toEqual(["body"]);
  });

  it("leaves out a shortcut whose schema is left out, never falling back to a range", async () => {
    const { code, reasons } = render(`
      import { z } from "zod";
      let calls = 0;
      calls++;
      export default defineEndpoint({
        method: "POST",
        validate: { body: { "application/json": z.object({}).refine(() => calls > 0), "*/*": z.string() } },
        handler: () => null,
      });
    `);
    expect(reasons).toEqual(["`calls` is reassigned at the top level"]);
    const { POST } = await evaluate(code);
    expect(Object.keys(POST)).toEqual(["body", "formData", "text"]);
    expect(POST.formData).toBe(POST.body["*/*"]);
  });

  it("gives no shortcut when a key of the body cannot be read", async () => {
    const { code, reasons } = render(`
      import { z } from "zod";
      export default defineEndpoint({
        method: "POST",
        validate: { body: { "application/json;charset=utf-8": z.object({}), "*/*": z.string() } },
        handler: () => null,
      });
    `);
    expect(reasons).toEqual([
      "`body` has a key that is not a media type: declare it without parameters",
    ]);
    expect(code).toContain('  "POST": { body: { "*/*": __schema0 } },');
  });

  it("refuses the body keys defineEndpoint refuses, with its hint", () => {
    const { reasons } = render(`
      import { z } from "zod";
      export default defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/*+json": z.object({}),
            "*/json": z.object({}),
            "json": z.object({}),
            "Application/JSON": z.object({}),
          },
        },
        handler: () => null,
      });
    `);
    const wildcard = "`*` stands only for a whole subtype (type/*) or for both (*/*)";
    expect(reasons).toEqual([
      `\`body\` has a key that is not a media type: ${wildcard}`,
      `\`body\` has a key that is not a media type: ${wildcard}`,
      "`body` has a key that is not a media type",
    ]);
  });

  it("gives no shortcut for a body map it reads only at runtime", async () => {
    const { code } = render(`
      import { z } from "zod";
      const bodies = () => ({ "application/json": z.object({}) });
      export default defineEndpoint({ method: "POST", validate: { body: bodies() }, handler: () => null });
    `);
    const { POST } = await evaluate(code);
    expect(Object.keys(POST)).toEqual(["body"]);
    expect(Object.keys(POST.body)).toEqual(["application/json"]);
  });
});

describe("renderRouteModule", () => {
  it("maps each operation to its file module, and one without schemas to {}", () => {
    expect(
      renderRouteModule([
        { method: "GET", module: "../files/a", operation: "GET" },
        { method: "HEAD", module: "../files/a", operation: "GET" },
        { method: "POST" },
      ]),
    ).toBe(
      [
        "// Generated by h3-route-tools/nuxt. Do not edit.",
        'import file0 from "../files/a";',
        "export default {",
        '  "GET": file0["GET"]!,',
        '  "HEAD": file0["GET"]!,',
        '  "POST": {},',
        "};",
        "",
      ].join("\n"),
    );
  });
});

describe("generateClientSchemas", () => {
  const rootDir = mkdtempSync(join(tmpdir(), "route-tools-generate-"));
  const nuxt = { options: { rootDir, alias: {} } } as unknown as Nuxt;
  const endpoint = (file: string, body: string) => {
    const path = join(rootDir, "server/api", file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      `import { z } from "zod";\nexport default defineEndpoint({ method: "POST", validate: { body: ${body} }, handler: () => null });\n`,
    );
    return path;
  };
  const notes = endpoint("notes.post.ts", "z.object({ text: z.string() })");
  const tags = endpoint("tags.post.ts", "z.object({ name: z.string() })");
  const routes = [
    { route: "/api/notes", method: "POST", handler: notes },
    { route: "/api/tags", method: "POST", handler: tags },
  ] as const;
  const read = (generation: Generation, file: string) =>
    [...generation.files].find(([key]) => key.endsWith(`\0${file}`))?.[1].extraction;

  it("reuses the reads and renders of the files whose contents are the same", () => {
    const first = generateClientSchemas(nuxt, { routes, records: [] });
    const same = generateClientSchemas(nuxt, { routes, records: [], previous: first });
    expect(same.templates).toEqual(first.templates);
    expect(read(same, notes)).toBe(read(first, notes));
    expect(read(same, tags)).toBe(read(first, tags));

    endpoint("notes.post.ts", "z.object({ text: z.string().min(1) })");
    const changed = generateClientSchemas(nuxt, { routes, records: [], previous: same });
    expect(read(changed, notes)).not.toBe(read(same, notes));
    expect(read(changed, tags)).toBe(read(same, tags));
    expect([...changed.templates.values()].join("\n")).toContain("z.string().min(1)");
    expect(changed.templates).not.toEqual(same.templates);
  });

  it("keeps only what the routes use", () => {
    const both = generateClientSchemas(nuxt, { routes, records: [] });
    const one = generateClientSchemas(nuxt, { routes: [routes[1]], records: [], previous: both });
    expect(read(one, notes)).toBeUndefined();
    expect(read(one, tags)).toBe(read(both, tags));
    expect([...one.routes.keys()]).toEqual(["/api/tags"]);
    expect([...one.scripts.keys()].every((source) => both.scripts.has(source))).toBe(true);
    expect(one.scripts.size).toBeLessThan(both.scripts.size);
  });
});

describe("createSchemaMacro", () => {
  const routes: Record<string, RouteSchemas> = {
    "/api/x": { module: "#build/route-tools/schemas/routes/abc", unread: {}, serverOnly: [] },
    "/api/u": {
      module: "#build/route-tools/schemas/routes/def",
      unread: { ALL: "server/api/u.ts: `method` is not a string literal or a list of them" },
      serverOnly: [],
    },
    "/api/s": {
      module: "#build/route-tools/schemas/routes/ghi",
      unread: {},
      serverOnly: [{ name: "isTaken", where: "server/api/s.ts:4:20" }],
    },
  };
  const warnings: string[] = [];
  const plugin = createSchemaMacro({
    runtime: "/pkg/runtime/app/schemas.mjs",
    autoImported: true,
    name: (file, position) =>
      relative("/app", file) + (position ? `:${position.line}:${position.column}` : ""),
    route: (path) => routes[path],
    pattern: (path) => (/^\/api\/items\/[^/]+$/.test(path) ? "/api/items/:id" : undefined),
    record: (path) =>
      path.startsWith("/api/admin/")
        ? { mount: "/api/admin", reason: "server/admin.ts: the record is not an object literal" }
        : undefined,
    warn: (message) => warnings.push(message),
  }).raw(undefined, { framework: "vite", versions: {} });
  const { transform: hook } = plugin as { transform: { handler: (...args: never[]) => unknown } };
  const transform = (code: string, id = "/app/composables/x.ts", context: object = {}) =>
    (
      hook.handler.call(context as never, code as never, id as never) as
        | { code: string }
        | undefined
    )?.code;
  const head = `import { useEndpointSchemas } from "h3-route-tools/nuxt/runtime";\n`;

  it("rewrites a call with a string literal to an import of its route's module", () => {
    const code = transform(
      `import { useEndpointSchemas } from "/pkg/runtime/app/schemas";\nconst { POST } = useEndpointSchemas("/api/x");`,
    );
    expect(code).toContain('import __routeSchemas0 from "#build/route-tools/schemas/routes/abc";');
    expect(code).toContain("const { POST } = __routeSchemas0;");
  });

  it("rewrites the auto-imported name, unbound or from #imports, and a namespace import's", () => {
    const call = "const schemas = __routeSchemas0;";
    expect(transform(`const schemas = useEndpointSchemas("/api/x");`)).toContain(call);
    expect(
      transform(
        `import { useEndpointSchemas } from "#imports";\nconst schemas = useEndpointSchemas("/api/x");`,
      ),
    ).toContain(call);
    expect(
      transform(
        `import * as runtime from "h3-route-tools/nuxt/runtime";\nconst schemas = runtime.useEndpointSchemas("/api/x");`,
      ),
    ).toContain(call);
  });

  it("reads a namespace import's function under a literal key, and fails the build for any other way to reach it", () => {
    const namespace = `import * as runtime from "h3-route-tools/nuxt/runtime";\n`;
    expect(transform(`${namespace}const s = runtime["useEndpointSchemas"]("/api/x");`)).toContain(
      "const s = __routeSchemas0;",
    );
    expect(transform(`${namespace}runtime.useEndpointFetch("/api/x");`)).toBeUndefined();
    for (const use of ["runtime[key]", "f(runtime)", "const { useEndpointSchemas: u } = runtime"]) {
      // Before the bare use of the next line
      expect(() => transform(`${namespace}${use};\nuseEndpointSchemas;`)).toThrow(
        /call it directly, with the path as a string literal \(at composables\/x\.ts:2:\d+\)/,
      );
    }
  });

  it("leaves a use in a type alone", () => {
    expect(
      transform(
        `${head}type Polls = ReturnType<typeof useEndpointSchemas<"/api/x">>;\nlet s: typeof useEndpointSchemas;\nconst t = s as typeof useEndpointSchemas;`,
      ),
    ).toBeUndefined();
  });

  it("fails the build for code using it that it cannot parse", () => {
    expect(() => transform(`${head}const a = ;\nuseEndpointSchemas("/api/x");`)).toThrow(
      "useEndpointSchemas: the code calling it could not be read: Unexpected token (at composables/x.ts:2:11)",
    );
    // As Nuxt finds the `<script>` blocks, a `>` in an attribute cuts the tag short
    const sfc = `<script setup lang="ts" generic="T extends Record<string, unknown>">\nconst s = useEndpointSchemas("/api/x");\n</script>\n`;
    expect(() => transform(sfc, "/app/pages/x.vue")).toThrow(
      "useEndpointSchemas: the code calling it could not be read",
    );
  });

  it("imports each route's module once", () => {
    const code = transform(
      `${head}const a = useEndpointSchemas("/api/x");\nconst b = useEndpointSchemas("/api/x");`,
    )!;
    expect(code.match(/import __routeSchemas/g)).toHaveLength(1);
    expect(code).toContain("const b = __routeSchemas0;");
  });

  it("leaves a shadowing local alone", () => {
    expect(
      transform(`const useEndpointSchemas = () => 1;\nuseEndpointSchemas("/api/x");`),
    ).toBeUndefined();
    const code = transform(
      `import { useEndpointSchemas as schemasOf } from "h3-route-tools/nuxt/runtime";\nfunction f(schemasOf) { return schemasOf("/api/x"); }\nschemasOf("/api/x");`,
    );
    expect(code).toContain('return schemasOf("/api/x");');
    expect(code).toContain("\n__routeSchemas0;");
  });

  it("leaves a re-export alone", () => {
    expect(
      transform(`export { useEndpointSchemas } from "/pkg/runtime/app/schemas";`),
    ).toBeUndefined();
  });

  it("keeps a directive prologue first", () => {
    expect(transform(`"use strict";\n${head}useEndpointSchemas("/api/x");`)).toMatch(
      /^"use strict";\nimport __routeSchemas0/,
    );
  });

  it("fails the build for any other use, a non-literal or extra argument, an unknown route", () => {
    const fails = (code: string, message: string) =>
      expect(() => transform(`${head}${code}`)).toThrow(message);
    fails("const get = useEndpointSchemas;", "useEndpointSchemas: call it directly");
    fails('_unref(useEndpointSchemas)("/api/x");', "useEndpointSchemas: call it directly");
    fails("useEndpointSchemas(path);", "useEndpointSchemas: pass the path as a string literal");
    fails(
      'useEndpointSchemas("/api/x", "post");',
      "useEndpointSchemas: pass the path as a string literal",
    );
    fails('useEndpointSchemas("/api/nope");', "useEndpointSchemas: no route serves '/api/nope'");
  });

  it("fails the build for a path an unread record may serve, naming the record and why", () => {
    expect(() => transform(`${head}useEndpointSchemas("/api/admin/users");`)).toThrow(
      "useEndpointSchemas: '/api/admin/users' may be served by the record mounted at '/api/admin', whose paths could not be read: server/admin.ts: the record is not an object literal (at composables/x.ts:2:1)",
    );
  });

  it("warns at the call of a route with an operation whose endpoint could not be read", () => {
    warnings.length = 0;
    const code = transform(
      `${head}const { ALL } = useEndpointSchemas("/api/u");\nuseEndpointSchemas("/api/x");`,
    );
    expect(code).toContain("const { ALL } = __routeSchemas0;");
    expect(warnings).toEqual([
      "useEndpointSchemas: the endpoint serving ALL '/api/u' could not be read, so ALL has no schemas: server/api/u.ts: `method` is not a string literal or a list of them (at composables/x.ts:2:17)",
    ]);
  });

  it("suggests the route pattern for a filled path", () => {
    expect(() => transform(`${head}useEndpointSchemas("/api/items/42");`)).toThrow(
      "useEndpointSchemas: no route is declared as '/api/items/42'. Pass the route's pattern: '/api/items/:id' (at composables/x.ts:2:1)",
    );
  });

  it("rewrites the script blocks of a .vue file as written, which share its module scope", () => {
    const sfc = [
      '<script lang="ts">',
      'import { useEndpointSchemas as schemasOf } from "h3-route-tools/nuxt/runtime";',
      "</script>",
      "",
      '<script setup lang="ts">',
      'const { POST } = schemasOf("/api/x");',
      "const count: number = 1;",
      "</script>",
      "",
      "<template><p>{{ count }}</p></template>",
    ].join("\n");
    const code = transform(sfc, "/app/pages/x.vue")!;
    expect(code).toContain(
      '<script setup lang="ts">\nimport __routeSchemas0 from "#build/route-tools/schemas/routes/abc";\n',
    );
    expect(code).toContain("const { POST } = __routeSchemas0;");
    // Vite's compiled script module, whose source the `.vue` file gave
    expect(
      transform(
        'const { POST } = useEndpointSchemas("/api/x");',
        "/app/pages/x.vue?vue&type=script&setup=true&lang.ts",
      ),
    ).toBeUndefined();
  });

  it("locates a call at its line in the .vue file, and refuses one in the template", () => {
    const sfc = (call: string, template = "") =>
      `<script setup lang="ts">\nconst a: number = 1;\n${call}\n</script>\n\n<template><p>{{ a }}${template}</p></template>\n`;
    expect(() => transform(sfc('useEndpointSchemas("/api/nope");'), "/app/pages/x.vue")).toThrow(
      "no route serves '/api/nope' (at pages/x.vue:3:1)",
    );
    expect(() =>
      transform(sfc("", '{{ useEndpointSchemas("/api/x") }}'), "/app/pages/x.vue"),
    ).toThrow(
      "useEndpointSchemas: call it in a `<script>` block, not in the template (at pages/x.vue:6:24)",
    );
    // A mention that is no call, or in a comment
    for (const template of [
      "<code>useEndpointSchemas</code>",
      '<!-- useEndpointSchemas("/api/x") -->',
    ]) {
      expect(transform(sfc("", template), "/app/pages/x.vue")).toBeUndefined();
    }
    // Nor one in a file not importing it, without the auto-import
    const plain = createSchemaMacro({
      runtime: "/pkg/runtime/app/schemas.mjs",
      autoImported: false,
      name: (file) => file,
      route: (path) => routes[path],
      pattern: () => undefined,
      record: () => undefined,
      warn: () => {},
    }).raw(undefined, { framework: "vite", versions: {} }) as {
      transform: { handler: (code: string, id: string) => unknown };
    };
    expect(
      plain.transform.handler(sfc("", '{{ useEndpointSchemas("/api/x") }}'), "/app/pages/x.vue"),
    ).toBeUndefined();
  });

  it("warns at the call of a route whose file uses a name only the server auto-imports", () => {
    warnings.length = 0;
    transform(`${head}useEndpointSchemas("/api/x");`);
    expect(warnings).toEqual([]);
    transform(`${head}const { POST } = useEndpointSchemas("/api/s");`);
    expect(warnings).toEqual([
      "useEndpointSchemas: `isTaken`, used in server/api/s.ts:4:20, is a server auto-import the app does not have, so this page fails to load the schemas of '/api/s'. If you need it in both the app and the server, move it to `shared/utils/` (at composables/x.ts:2:18)",
    ]);
  });

  it("warns once per version of a file, which webpack passes once per block", () => {
    warnings.length = 0;
    const sfc =
      '<script setup lang="ts">\nconst { ALL } = useEndpointSchemas("/api/u");\n</script>\n';
    transform(sfc, "/app/pages/u.vue");
    transform(sfc, "/app/pages/u.vue?vue&type=script&setup=true&lang.ts");
    expect(warnings).toHaveLength(1);
    transform(`${sfc}\n`, "/app/pages/u.vue");
    expect(warnings).toHaveLength(2);
  });
});
