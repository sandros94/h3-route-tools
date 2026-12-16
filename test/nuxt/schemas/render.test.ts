import { describe, expect, it } from "vitest";

import { renderRouteModule } from "../../../src/nuxt/schemas/render.ts";
import { loadSchemaModule, renderSchemas } from "./schema-module.ts";

describe("renderSchemaModule", () => {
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

  it("tells a body schema from a body map at runtime, as the endpoint does, and keeps a missing body as it is", async () => {
    const textOnly = renderSchemas(`
      import { z } from "zod";
      export default defineEndpoint({ method: "POST", validate: { params: z.object({ id: z.string() }), body: { "text/plain": z.string() } }, handler: () => null });
    `);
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
    // A body map written inline needs no runtime check
    expect(textOnly.code).toContain("const __schema0 = (z.object({ id: z.string() }));");
    expect(textOnly.code).not.toContain("bodyOf");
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

  it("unwraps descriptors returned by a factory in a media slot or an entire body map", async () => {
    const { code, refused } = renderSchemas(`
      import { z } from "zod";
      const Object = z.object({ id: z.string().transform(Number) });
      const signed = () => ({ schema: Object, parse: (req: Request) => req.json() });
      const bodies = () => ({ "application/json": signed(), "application/custom+json": Object });
      export default defineEndpoint({
        post: { validate: { body: { "application/json": signed() } }, handler: () => null },
        put: { validate: { body: bodies() }, handler: () => null },
      });
    `);

    const { POST, PUT } = await loadSchemaModule(code);

    expect(refused).toEqual([]);
    expect(POST.json).toBe(POST.body["application/json"]);
    expect(POST.json).toBe(PUT.body["application/custom+json"]);
    expect(PUT.body["application/json"]).toBe(POST.json);
    expect(POST.json.parse({ id: "42" })).toEqual({ id: 42 });
    expect(Object.keys(PUT)).toEqual(["body"]);
  });

  describe("body shortcuts", () => {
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
