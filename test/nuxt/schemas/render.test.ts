import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { extractInputSchemas } from "../../../src/nuxt/schemas/extract.ts";
import {
  createFreeNamer,
  getRefusedSchemas,
  renderRouteModule,
  renderSchemaModule,
} from "../../../src/nuxt/schemas/render.ts";

const FILE = "/app/server/api/x.ts";

describe("renderSchemaModule", () => {
  it("keeps a name the file neither imports nor declares, which dev checks where it runs", async () => {
    const source = `
      import { z } from "zod";
      export default defineEndpoint({ method: "POST", validate: { query: z.object({ at: z.date().max(new Date()), sku: z.enum(products) }), body: z.enum(products) }, handler: () => null });
    `;

    const { code, globals, refused } = renderSchemas(source);

    expect(refused).toEqual([]);
    expect([...globals]).toEqual([
      ["Date", source.indexOf("Date")],
      ["products", source.indexOf("products")],
    ]);
    expect(code).toContain("z.enum(products)");
    expect(code).toContain(
      'if (import.meta.dev && typeof products === "undefined") console.warn("useEndpointSchemas: `products`, used in server/api/x.ts, is not available in the app. If you need it in both the app and the server, move it to `shared/utils/`.");',
    );
    expect(code).toContain('if (import.meta.dev && typeof Date === "undefined")');
    // Without a global the module throws where it runs, as any code using it would
    await expect(loadSchemaModule(code)).rejects.toThrow("products is not defined");
  });

  it("imports what a schema needs as written, for Vite and Nuxt to resolve and protect as app code", () => {
    const { code, refused } = renderSchemas(`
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

  it("writes each import as the file does: default, namespace, renamed, string-named or type-only", () => {
    const { code, refused } = renderSchemas(`
      import Base from "~~/shared/base";
      import * as v from "valibot";
      import type * as Types from "~~/shared/types";
      import { Title as Heading, "a-b" as Ab } from "~~/shared/odd";
      export default defineEndpoint({ method: "POST", validate: { query: v.custom<Types.Query>(() => true), body: { "application/json": v.object({ base: Base, title: Heading }), "text/plain": Ab } }, handler: () => null });
    `);

    expect(refused).toEqual([]);
    expect(code.split("\n").filter((line) => line.startsWith("import "))).toEqual([
      'import * as v from "valibot";',
      'import type * as Types from "~~/shared/types";',
      'import Base from "~~/shared/base";',
      'import { Title as Heading, "a-b" as Ab } from "~~/shared/odd";',
    ]);
  });

  it("names its own bindings apart from the file's", async () => {
    const { code } = renderSchemas(`
      import { z } from "zod";
      const schema0 = z.object({ q: z.string() });
      const __schema0 = z.object({ title: z.string() });
      export default defineEndpoint({ method: "POST", validate: { query: schema0, body: __schema0 }, handler: () => null });
    `);

    const schemas = await loadSchemaModule(code);

    expect(Object.keys(schemas.POST)).toEqual(["query", "body", "json"]);
  });

  it("declares what the schemas need in the file's order", async () => {
    const { code } = renderSchemas(`
      import { z } from "zod";
      const Title = z.string();
      const Draft = z.object({ title: Title });
      export default defineEndpoint({ method: "POST", validate: { body: z.object({ draft: Draft, title: Title }) }, handler: () => null });
    `);

    const { POST } = await loadSchemaModule(code);

    expect(code.indexOf("const Title")).toBeLessThan(code.indexOf("const Draft"));
    expect(await POST.json["~standard"].validate({ draft: { title: "a" }, title: "b" })).toEqual({
      value: { draft: { title: "a" }, title: "b" },
    });
  });

  it("leaves a refused schema out of its operation", () => {
    const { code, reasons } = renderSchemas(`
      import { z } from "zod";
      const Remote = z.object({ q: await fetchSchema() });
      export default defineEndpoint({ method: "GET", validate: { params: z.object({ id: z.string() }), query: Remote }, handler: () => null });
    `);

    expect(reasons).toEqual(["it awaits at the top level"]);
    expect(code).toContain('  "GET": { params: __schema0 },');
  });

  it("declares the body helper only for a body it reads at runtime", () => {
    const { code } = renderSchemas(`
      import { z } from "zod";
      export default defineEndpoint({ method: "POST", validate: { params: z.object({ id: z.string() }), body: { "text/plain": z.string() } }, handler: () => null });
    `);

    expect(code).toContain("const __schema0 = (z.object({ id: z.string() }));");
    expect(code).not.toContain("bodyOf");
  });

  it("tells a body schema from a body map at runtime, as the endpoint does, and keeps a missing body as it is", async () => {
    const { code } = renderSchemas(`
      import { z } from "zod";
      const bodies = { "application/json": z.object({ a: z.string() }), "text/plain": z.string() };
      const noBody = undefined;
      export default defineEndpoint({
        put: { validate: { body: bodies }, handler: () => null },
        post: { validate: { body: z.object({ b: z.string() }) }, handler: () => null },
        patch: { validate: { body: noBody }, handler: () => null },
      });
    `);

    const schemas = await loadSchemaModule(code);

    expect(Object.keys(schemas.PUT.body)).toEqual(["application/json", "text/plain"]);
    expect(Object.keys(schemas.POST.body)).toEqual(["application/json"]);
    expect(schemas.PATCH).toEqual({ body: undefined });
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

    const publicPath = renderSchemas(source, {
      route: "/api",
      record: true,
      path: "/api/public/:id",
    });
    const admin = renderSchemas(source, { route: "/api", record: true, path: "/api/admin/:id" });

    expect(publicPath.code).not.toMatch(/Secret|secretKey|POST/);
    expect(publicPath.globals).toEqual(new Map());
    expect(Object.keys(await loadSchemaModule(publicPath.code))).toEqual(["GET"]);
    expect(admin.code).toContain('import { Secret } from "~~/server/utils/admin";');
    expect([...admin.globals.keys()]).toEqual(["secretKey"]);
  });

  describe("body shortcuts", () => {
    it("gives a bare schema as json, the very schema body holds under application/json", async () => {
      const { code } = renderSchemas(`
        import { z } from "zod";
        export default defineEndpoint({ method: "POST", validate: { body: z.object({ title: z.string() }) }, handler: () => null });
      `);

      const { POST } = await loadSchemaModule(code);

      expect(Object.keys(POST)).toEqual(["body", "json"]);
      expect(POST.json).toBe(POST.body["application/json"]);
    });

    it("keeps each library's schema as it is: an ArkType type callable, a valibot schema with its internals", async () => {
      const { code } = renderSchemas(`
        import { type } from "arktype";
        import * as v from "valibot";
        export default defineEndpoint({
          post: { validate: { body: type({ title: "string" }) }, handler: () => null },
          put: { validate: { body: v.object({ title: v.string() }) }, handler: () => null },
        });
      `);

      const { POST, PUT } = await loadSchemaModule(code);

      expect(POST.json({ title: "a" })).toEqual({ title: "a" });
      expect(PUT.json.kind).toBe("schema");
      expect(PUT.json).toBe(PUT.body["application/json"]);
    });

    it("picks for each the schema the server validates a JSON, FormData or string body with", async () => {
      const { code } = renderSchemas(`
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

      const { POST } = await loadSchemaModule(code);

      expect(POST.json).toBe(POST.body["application/json"]);
      expect(POST.formData).toBe(POST.body["multipart/form-data"]);
      expect(POST.text).toBe(POST.body["text/plain"]);
    });

    it("picks the most specific declared range, as the server does", async () => {
      const { code } = renderSchemas(`
        import { z } from "zod";
        export default defineEndpoint({
          method: "POST",
          validate: { body: { "*/*": z.string(), "application/*": z.unknown(), "application/merge-patch+json": z.object({}) } },
          handler: () => null,
        });
      `);

      const { POST } = await loadSchemaModule(code);

      expect(POST.json).toBe(POST.body["application/*"]);
      expect(POST.formData).toBe(POST.body["*/*"]);
      expect(POST.text).toBe(POST.body["*/*"]);
    });

    it("leaves out a shortcut whose body the server answers with 415", async () => {
      const { code } = renderSchemas(`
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

      expect(Object.keys((await loadSchemaModule(code)).POST)).toEqual(["body"]);
    });

    it("leaves out a shortcut whose schema is left out, never falling back to a range", async () => {
      const { code, reasons } = renderSchemas(`
        import { z } from "zod";
        let calls = 0;
        calls++;
        export default defineEndpoint({
          method: "POST",
          validate: { body: { "application/json": z.object({}).refine(() => calls > 0), "*/*": z.string() } },
          handler: () => null,
        });
      `);

      const { POST } = await loadSchemaModule(code);

      expect(reasons).toEqual(["`calls` is reassigned at the top level"]);
      expect(Object.keys(POST)).toEqual(["body", "formData", "text"]);
      expect(POST.formData).toBe(POST.body["*/*"]);
    });

    it("gives no shortcut when a key of the body cannot be read", () => {
      const { code, reasons } = renderSchemas(`
        import { z } from "zod";
        export default defineEndpoint({
          method: "POST",
          validate: { body: { "application/json;charset=utf-8": z.object({}), "*/*": z.string() } },
          handler: () => null,
        });
      `);

      expect(reasons).toEqual([
        "`body` has a key that is not a media type: declare it without parameters or whitespace",
      ]);
      expect(code).toContain('  "POST": { body: { "*/*": __schema0 } },');
    });

    it("gives no shortcut for a body map it reads only at runtime", async () => {
      const { code } = renderSchemas(`
        import { z } from "zod";
        const bodies = () => ({ "application/json": z.object({}) });
        export default defineEndpoint({ method: "POST", validate: { body: bodies() }, handler: () => null });
      `);

      const { POST } = await loadSchemaModule(code);

      expect(Object.keys(POST)).toEqual(["body"]);
      expect(Object.keys(POST.body)).toEqual(["application/json"]);
    });
  });
});

describe("renderRouteModule", () => {
  it("maps each operation to its file module, and one without schemas to {}", () => {
    const code = renderRouteModule([
      { method: "GET", module: "../files/a", operation: "GET" },
      { method: "HEAD", module: "../files/a", operation: "GET" },
      { method: "PUT", module: "../files/b" },
      { method: "POST" },
    ]);

    expect(code).toBe(
      [
        "// Generated by h3-route-tools/nuxt. Do not edit.",
        'import file0 from "../files/a";',
        "export default {",
        '  "GET": file0["GET"]!,',
        '  "HEAD": file0["GET"]!,',
        '  "PUT": {},',
        '  "POST": {},',
        "};",
        "",
      ].join("\n"),
    );
  });
});

describe("getRefusedSchemas", () => {
  it("lists the unread endpoints, then each refused schema with its place and media type", () => {
    const code = `
      import { z } from "zod";
      import { item } from "~~/shared/endpoints";
      let calls = 0;
      calls++;
      export default defineEndpoints({
        "/items": defineEndpoint(item),
        "/notes": defineEndpoint({ method: "POST", validate: { query: z.object({}).refine(() => calls > 0), body: { "application/json": z.object({}).refine(() => calls > 0) } }, handler: () => null }),
      });
    `;
    const extraction = extractInputSchemas(code, FILE, { route: "/api", record: true });
    const reassigned = "`calls` is reassigned at the top level";

    expect(getRefusedSchemas(extraction)).toEqual([
      {
        path: "/api/items",
        reason: "the endpoint definition is not an object literal",
        at: code.indexOf("item)"),
      },
      {
        path: "/api/notes",
        method: "POST",
        part: "query",
        reason: reassigned,
        at: code.indexOf("z.object({}).refine"),
      },
      {
        path: "/api/notes",
        method: "POST",
        part: "body",
        mediaType: "application/json",
        reason: reassigned,
        at: code.lastIndexOf("z.object({}).refine"),
      },
    ]);
  });
});

describe("createFreeNamer", () => {
  it("prefixes a name with more underscores than the source ever uses in a row", () => {
    expect(createFreeNamer("const a = 1;")("schema0")).toBe("__schema0");
    expect(createFreeNamer("const __a = 1, ___b = 2;")("schema0")).toBe("____schema0");
  });
});

/** Extracts the schemas of `code` as the endpoint file `/app/server/api/x.ts`, and renders the module of `path`, the route by default. */
function renderSchemas(
  code: string,
  {
    route = "/api/x",
    record = false,
    path = route,
  }: { route?: string; record?: boolean; path?: string } = {},
) {
  const extraction = extractInputSchemas(code, FILE, { route, record });
  const rendered = renderSchemaModule(extraction, {
    path,
    code,
    file: "server/api/x.ts",
    // As the module does: as written, a relative source made absolute
    resolve: ({ source }) => (source.startsWith(".") ? join(dirname(FILE), source) : source),
  });
  const refused = getRefusedSchemas(extraction);

  return { extraction, ...rendered, refused, reasons: refused.map(({ reason }) => reason) };
}

/** Imports a rendered schema module, its schema libraries resolved from this package. */
async function loadSchemaModule(code: string) {
  const dir = mkdtempSync(join(tmpdir(), "route-tools-schemas-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  let source = code;
  for (const library of ["zod", "valibot", "arktype"]) {
    const specifier = JSON.stringify(import.meta.resolve(library));
    source = source.replaceAll(`from "${library}"`, `from ${specifier}`);
  }

  writeFileSync(join(dir, "schemas.ts"), source);

  return (await import(join(dir, "schemas.ts"))).default;
}
