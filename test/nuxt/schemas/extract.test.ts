import { describe, expect, it } from "vitest";

import { getRefusedSchemas } from "../../../src/nuxt/schemas/render.ts";
import { loadSchemaModule, renderSchemas } from "./schema-module.ts";

describe("extractInputSchemas", () => {
  it("follows references in type assertions, instantiations, defaults, enums and function signatures", () => {
    const { code, refused } = renderSchemas(`
      import { z } from "zod";
      import type { Base } from "~~/shared/types";
      import { cfg, Fallback } from "~~/shared/config";
      const Title = z.string();
      const make = <T,>(value: T) => z.custom<T>(() => value !== undefined);
      const custom = make<Base>;
      const { Limit = Fallback } = cfg;
      enum Level { Low = Limit }
      enum Tier { Free }
      function shape(input: Base): z.ZodType<Base> { return z.custom<Base>(() => input !== undefined); }
      export default defineEndpoint({
        method: "POST",
        validate: { query: z.object({ a: <any>Title, b: custom({} as Base), level: z.enum(Level), tier: z.custom<Tier>() }), headers: shape({} as Base) },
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
      // An enum used only as a type
      "enum Tier { Free }",
      "function shape(input: Base)",
    ]) {
      expect(code).toContain(line);
    }
  });

  it("emits each declarator on its own, a destructuring one too, leaving out its neighbours", () => {
    const { code, refused } = renderSchemas(`
      import { z } from "zod";
      import { shapes, list } from "~~/shared/shapes";
      const Title = z.string(), apiKey = "sk-live-123";
      const { Slug, ...rest } = shapes, secret = "pw-456";
      const [First = z.string(), ...Others] = list;
      export default defineEndpoint({ method: "POST", validate: { body: z.object({ title: Title, slug: Slug, first: First, others: z.tuple(Others) }) }, handler: () => apiKey + secret + rest });
    `);

    expect(refused).toEqual([]);
    expect(code).toContain("const Title = z.string();");
    expect(code).toContain("const { Slug, ...rest } = shapes;");
    expect(code).toContain("const [First = z.string(), ...Others] = list;");
    expect(code).not.toMatch(/sk-live-123|pw-456/);
  });

  it("leaves out the top-level side effects of the file, such as a global schema setup", () => {
    const { code } = renderSchemas(`
      import "@valibot/i18n/de";
      import * as v from "valibot";
      v.setGlobalConfig({ lang: "de" });
      export default defineEndpoint({ method: "POST", validate: { body: v.object({ title: v.string() }) }, handler: () => null });
    `);

    expect(code).toContain('import * as v from "valibot";');
    expect(code).not.toMatch(/@valibot\/i18n|setGlobalConfig/);
  });

  it("refuses what the extraction cannot follow, with its reason", () => {
    expect(extractReasons("{ body: z.instanceof(Shape) }", "class Shape {}")).toEqual([
      "`Shape` is a class the extraction cannot follow",
    ]);
    expect(extractReasons("{ body: z.custom<Shape>() }", "class Shape {}")).toEqual([
      "`Shape` is a class the extraction cannot follow",
    ]);
    expect(
      extractReasons(
        "{ body: Shapes.Body }",
        "namespace Shapes { export const Body = z.object({}); }",
      ),
    ).toEqual(["`Shapes` is a declaration the extraction cannot follow"]);
    expect(extractReasons("{ body: z.lazy(() => import('./other')) }")).toEqual([
      "it imports with `import()`",
    ]);
    expect(extractReasons("{ body: z.custom<import('./types').Query>() }")).toEqual([
      "it imports with `import()`",
    ]);
    expect(extractReasons("{ ...shared }", "const shared = {};")[0]).toBe(
      "`validate` has a spread or a computed key",
    );
    expect(extractReasons('{ body: { "application/json": z.string(), ...more } }')).toEqual([
      "`body` has a spread or a computed key",
    ]);
  });

  it("refuses a top-level await, never one inside a function", () => {
    expect(
      extractReasons("{ body: Remote }", "const Remote = z.object({ id: await fetchSchema() });"),
    ).toEqual(["it awaits at the top level"]);
    expect(
      extractReasons(
        "{ body: z.string().refine(isFree) }",
        "const isFree = async (name: string) => !(await findUser(name));",
      ),
    ).toEqual([]);
    expect(
      extractReasons(
        "{ body: Remote }",
        "const load = async () => await fetchSchema();\nconst Remote = z.object({ id: await load() });",
      ),
    ).toEqual(["it awaits at the top level"]);
  });

  it("refuses a binding the file reassigns at the top level, by any pattern, at the slot using it, never a local of the same name", () => {
    const reassigned = ["`Body` is reassigned at the top level"];
    const code = `import { z } from "zod";
let Body = z.object({});
Body = z.object({ id: z.string() });
export default defineEndpoint({ method: "POST", validate: { body: Body }, handler: () => null });
`;

    expect(renderSchemas(code).refused.map(({ at }) => at)).toEqual([code.indexOf("Body }")]);

    for (const write of [
      "Body = Body.strict();",
      "for (Body of [z.string()]);",
      "[Body] = [z.string()];",
      "({ ...Body } = {});",
      "[...Body] = [];",
      "({ shape: Body = z.string() } = {});",
    ]) {
      expect(extractReasons("{ body: Body }", `let Body: any = z.object({});\n${write}`)).toEqual(
        reassigned,
      );
    }

    expect(
      extractReasons(
        "{ body: Body }",
        "const Body = z.object({});\nfor (const Body of [z.string()]);",
      ),
    ).toEqual([]);
    expect(
      extractReasons(
        "{ body: Body }",
        "const Body = z.object({});\nfunction reset() { let Body = 1; Body = 2; return Body; }",
      ),
    ).toEqual([]);
  });

  it("checks a name the file only declares ambiently, never a constant of the global object, a type or a name read with `typeof`", () => {
    const { code, globals } = renderSchemas(`
      import { z } from "zod";
      declare const limit: number;
      const Tz = typeof Intl === "undefined" ? z.string() : z.enum(Intl.supportedValuesOf("timeZone"));
      export default defineEndpoint({
        method: "GET",
        validate: {
          query: z.object({
            tz: Tz,
            n: z.number().max(Infinity).default(NaN),
            w: z.custom<Window>(() => globalThis !== undefined),
            q: z.string().transform((t) => (t === "" ? undefined : t)),
            min: z.number().min(-limit),
          }),
        },
        handler: () => null,
      });
    `);

    // A name read with another operator than `typeof` is checked
    expect([...globals.keys()]).toEqual(["limit"]);
    expect(code.match(/console\.warn/g)).toHaveLength(1);
    expect(code).not.toContain("declare const");
  });

  it("follows a never-reassigned const bound to a name, through `as`, `satisfies`, `!` and parentheses", () => {
    const { extraction, refused } = renderSchemas(`
      import { z } from "zod";
      const validate = ({ body: z.object({ title: z.string() }) }) as const;
      const definition = { method: "POST" as const, validate, handler: () => null } satisfies object;
      export default defineEndpoint(definition!);
    `);

    expect(refused).toEqual([]);
    expect(extraction.operations.map(({ method, slots }) => [method, slots.length])).toEqual([
      ["POST", 1],
    ]);
    expect(extractReasons("validate", "let validate = { body: z.string() };")).toEqual(
      Array(4).fill("`validate` is not an object literal"),
    );
    expect(
      extractReasons(
        "validate",
        "const shapes = { validate: { body: z.string() } };\nconst { validate } = shapes;",
      ),
    ).toEqual(Array(4).fill("`validate` is not an object literal"));
  });

  it("reads an object a top-level const binds as if written inline, keeping its other keys out", async () => {
    const { code } = renderSchemas(`
      import { z } from "zod";
      import { audit } from "~~/server/utils/audit";
      const validate = { query: z.object({ q: z.string() }), response: { 200: z.object({ rating: z.number() }) }, onError: () => audit() };
      const post = { validate: { body: z.object({ title: z.string() }) }, handler: () => null };
      const endpoint = { validate, post };
      export default defineEndpoint(endpoint);
    `);

    expect(code).not.toMatch(/rating|audit/);
    expect(Object.keys((await loadSchemaModule(code)).POST)).toEqual(["query", "body", "json"]);
  });

  it("reads `method` as a string literal or a list of them, else leaves the endpoint unread", () => {
    const listed = renderSchemas(
      'export default defineEndpoint({ method: ["get", "post"], handler: () => null });',
    );

    expect(listed.extraction.operations.map(({ method }) => method)).toEqual(["GET", "POST"]);

    for (const method of ["verb", '["GET", verb]']) {
      const code = `export default defineEndpoint({ method: ${method}, handler: () => null });`;

      const { extraction } = renderSchemas(code);

      expect(extraction.operations).toEqual([]);
      expect(extraction.unread).toEqual([
        {
          path: "/api/x",
          reason: "`method` is not a string literal or a list of them",
          at: code.indexOf(method),
        },
      ]);
    }
  });

  it("reads only the own method keys of a multi-method endpoint, never one its object inherits", () => {
    const { extraction } = renderSchemas(`
      import { z } from "zod";
      export default defineEndpoint({
        get: { validate: { query: z.object({ q: z.string() }) }, handler: () => null },
        toString: { validate: { query: z.object({ q: z.string() }) }, handler: () => null },
      });
    `);

    expect(extraction.operations.map(({ method }) => method)).toEqual(["GET"]);
  });

  it("layers the shared schemas of a multi-method endpoint under each method, the own ones first, and keeps them under ALL when they hold params, query or headers", async () => {
    const { code, extraction } = renderSchemas(`
      import { z } from "zod";
      export default defineEndpoint({
        validate: { params: z.object({ id: z.string() }), query: z.object({ q: z.string() }) },
        get: { handler: () => null },
        patch: { validate: { query: z.object({ dry: z.boolean() }), body: z.object({ title: z.string() }) }, handler: () => null },
      });
    `);

    const schemas = await loadSchemaModule(code);

    expect(extraction.operations.map(({ method, shared }) => [method, shared])).toEqual([
      ["ALL", true],
      ["GET", undefined],
      ["PATCH", undefined],
    ]);
    expect(code).toContain("(z.object({ dry: z.boolean() })) ?? (z.object({ q: z.string() }))");
    expect(Object.keys(schemas)).toEqual(["ALL", "GET", "PATCH"]);
    expect(Object.keys(schemas.ALL)).toEqual(["params", "query"]);
    expect(Object.keys(schemas.GET)).toEqual(["params", "query"]);
    expect(Object.keys(schemas.PATCH)).toEqual(["params", "query", "body", "json"]);

    const responseOnly = renderSchemas(`
      import { z } from "zod";
      export default defineEndpoint({
        validate: { response: z.object({}) },
        get: { validate: { query: z.object({ q: z.string() }) }, handler: () => null },
      });
    `);

    expect(
      responseOnly.extraction.operations.map(({ method, slots }) => [
        method,
        slots.map(({ part }) => part),
      ]),
    ).toEqual([["GET", ["query"]]]);
  });

  it("refuses a method's own query, headers and body when its validate or itself cannot be read, and every method's params, query and headers for the shared validate", () => {
    const code = `
      import { z } from "zod";
      import { patchValidate, putOperation } from "~~/shared/validate";
      export default defineEndpoint({
        validate: { params: z.object({ id: z.string() }), query: z.object({ q: z.string() }) },
        patch: { validate: patchValidate, handler: () => null },
        put: putOperation,
      });
    `;

    const { extraction } = renderSchemas(code);
    const [, patch, put] = extraction.operations;

    expect(patch!.slots.map(({ part, refused }) => [part, refused])).toEqual([
      ["params", undefined],
      ["query", "`patch.validate` is not an object literal"],
      ["headers", "`patch.validate` is not an object literal"],
      ["body", "`patch.validate` is not an object literal"],
    ]);
    expect(put!.slots.map(({ part, refused }) => [part, refused])).toEqual([
      ["params", undefined],
      ["query", "`put` is not an object literal"],
      ["headers", "`put` is not an object literal"],
      ["body", "`put` is not an object literal"],
    ]);
    expect(
      getSnippetsAt(
        code,
        getRefusedSchemas(extraction).map(({ at }) => at),
      ),
    ).toEqual([...Array(3).fill("patchValidate"), ...Array(3).fill("putOperation")]);

    const shared = renderSchemas(`
      import { sharedValidate } from "~~/shared/validate";
      export default defineEndpoint({ validate: sharedValidate, get: { handler: () => null } });
    `);

    expect(
      shared.extraction.operations.map(({ method, slots }) => [
        method,
        slots.map(({ part, refused }) => [part, refused]),
      ]),
    ).toEqual([
      [
        "GET",
        [
          ["params", "`validate` is not an object literal"],
          ["query", "`validate` is not an object literal"],
          ["headers", "`validate` is not an object literal"],
        ],
      ],
    ]);
  });

  it("refuses the body keys defineEndpoint refuses, with its hint", () => {
    const { reasons } = renderSchemas(`
      import { z } from "zod";
      export default defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "*/json": z.object({}),
            "json": z.object({}),
            "Application/JSON": z.object({}),
            "text/café": z.string(),
          },
        },
        handler: () => null,
      });
    `);

    expect(reasons).toEqual([
      "`body` has a key that is not a media type: `*` as the type matches no request, declare `*/*` or name the type",
      "`body` has a key that is not a media type",
      "`body` has a key that is not a media type: declare it lowercase",
      "`body` has a key that is not a media type: its type and subtype take one or more letters, digits or !#$%&'*+-.^_`|~",
    ]);
  });

  it("keeps only the schema of an inline or local body descriptor in the client module", async () => {
    const { code, globals, refused } = renderSchemas(`
      import { z } from "zod";
      import { verify } from "./verify.server";
      const schema = z.object({ id: z.string().transform(Number) });
      const signed = { schema, parse: verify } as const;
      const entry = signed satisfies object;
      export default defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/json": entry,
            "text/plain": {
              schema: z.string().trim(),
              async parse(req) { return (await import("./decode.server")).decode(req, serverKey) },
            },
            "multipart/form-data": z.object({ file: z.file() }),
          },
        },
        handler: () => null,
      });
    `);

    expect(refused).toEqual([]);
    expect([...globals.keys()]).toEqual(["Number"]);
    expect(code).not.toMatch(/verify|signed|decode|serverKey|parse/);

    const { POST } = await loadSchemaModule(code);

    expect(POST.json).toBe(POST.body["application/json"]);
    expect(POST.json.parse({ id: "42" })).toEqual({ id: 42 });
    expect(POST.text.parse(" note ")).toBe("note");
    expect(POST.formData).toBe(POST.body["multipart/form-data"]);
  });

  it("refuses an unreadable descriptor or schema without importing the parser or falling back to a range", async () => {
    const { code, reasons } = renderSchemas(`
      import { z } from "zod";
      import { verify, options } from "./verify.server";
      export default defineEndpoint({
        method: "POST",
        validate: {
          body: {
            "application/json": { schema: z.string(), ...options },
            get "application/xml"() { return { schema: z.string(), parse: verify } },
            "text/plain": { get schema() { return z.string() }, parse: verify },
            "multipart/form-data": { schema: await loadSchema(), parse: verify },
            "*/*": z.unknown(),
          },
        },
        handler: () => null,
      });
    `);

    expect(reasons).toEqual([
      "the body entry has a spread or a computed key",
      "the body entry is not a data property",
      "`schema` is not a data property",
      "it awaits at the top level",
    ]);
    expect(code).not.toMatch(/verify|options|loadSchema/);

    const { POST } = await loadSchemaModule(code);

    expect(Object.keys(POST)).toEqual(["body"]);
    expect(Object.keys(POST.body)).toEqual(["*/*"]);
  });

  it("keeps a bare Standard Schema even when it also has schema and parse properties", async () => {
    const { code, refused } = renderSchemas(`
      import { z } from "zod";
      const Body = { "~standard": z.string()["~standard"], schema: z.number(), parse: Number };
      export default defineEndpoint({ method: "POST", validate: { body: { "application/json": Body } }, handler: () => null });
    `);

    const { POST } = await loadSchemaModule(code);

    expect(refused).toEqual([]);
    expect(await POST.json["~standard"].validate("note")).toEqual({ value: "note" });
  });

  it("drops an undefined media type", () => {
    const { code, extraction } = renderSchemas(`
      import { z } from "zod";
      export default defineEndpoint({ method: "POST", validate: { body: { "application/json": z.string(), "text/plain": undefined } }, handler: () => null });
    `);

    expect(extraction.operations[0]!.slots.map(({ mediaType }) => mediaType)).toEqual([
      "application/json",
    ]);
    expect(code).not.toContain("text/plain");
  });

  it("mounts a record's endpoints at their full paths, as the router does", () => {
    const { extraction } = renderSchemas(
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

    expect(extraction.operations.map(toOperationLine)).toEqual([
      "ALL /api/items/:id",
      "GET /api/items/:id",
      "GET /api/admin",
      "GET /api/v1/x",
    ]);
  });

  it("tells an unread endpoint of a record, at its path, from an unread record, mounted over its paths", () => {
    expect(
      extractUnreadEndpoints(`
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
    expect(extractUnreadEndpoints("export default admin;")).toEqual([
      {
        path: "/api",
        record: true,
        reason: "the default export is not a `defineEndpoints` call of this file",
        at: expect.any(Number),
      },
    ]);
    expect(extractUnreadEndpoints("export const admin = 1;")).toEqual([
      {
        path: "/api",
        record: true,
        reason: "the default export is not a `defineEndpoints` call of this file",
        at: 0,
      },
    ]);
  });

  it("reads no operation from a route file's default export that is no `defineEndpoint` call", () => {
    const empty = { operations: [], units: new Map(), unread: [] };

    expect(
      renderSchemas(
        'export default defineEndpoints({ "/x": defineEndpoint({ method: "GET", handler: () => null }) });',
      ).extraction,
    ).toEqual(empty);
    expect(
      renderSchemas("export default defineHandler(() => null);").extraction.operations,
    ).toEqual([]);
  });

  it("reads `typeof` of a value's member and of a type-only import as the value and the import, a qualified type name as a type", () => {
    const { code, globals, refused } = renderSchemas(`
      import { z } from "zod";
      import type { Shape } from "~~/shared/shape";
      import { type Meta } from "~~/shared/meta";
      import * as Types from "~~/shared/types";
      const cfg = { inner: { a: 1 } };
      export default defineEndpoint({ method: "POST", validate: { body: z.custom<typeof cfg.inner & typeof Shape & typeof Meta & Types.Query>() }, handler: () => null });
    `);

    expect(refused).toEqual([]);
    expect(globals).toEqual(new Map());
    expect(code).toContain("const cfg = { inner: { a: 1 } };");
    expect(code).toContain('import type { Shape } from "~~/shared/shape";');
    expect(code).toContain('import type { Meta } from "~~/shared/meta";');
    expect(code).toContain('import type * as Types from "~~/shared/types";');
  });

  it("keeps every declaration of a merged interface and an overloaded function", () => {
    const { code, refused } = renderSchemas(`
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

  it("reads an import of defineEndpoint or defineEndpoints under another name", () => {
    const { extraction } = renderSchemas(
      `
      import { defineEndpoint as endpoint, defineEndpoints as endpoints } from "h3-route-tools";
      import { z } from "zod";
      export default endpoints({ "/x": endpoint({ method: "GET", validate: { query: z.object({ q: z.string() }) }, handler: () => null }) });
    `,
      { route: "/api", record: true },
    );

    expect(extraction.unread).toEqual([]);
    expect(extraction.operations.map(toOperationLine)).toEqual(["GET /api/x"]);
  });

  it("reads the last of a repeated key, as the object literal holds at runtime", async () => {
    const { extraction, code } = renderSchemas(`
      import { z } from "zod";
      export default defineEndpoint({
        validate: { query: z.object({ a: z.string() }), query: z.object({ b: z.string() }) },
        get: { handler: () => null },
        get: { validate: { body: z.object({ c: z.string() }) }, handler: () => null },
      });
    `);

    expect(extraction.operations.map(({ method }) => method)).toEqual(["ALL", "GET"]);
    expect(code).not.toContain("a: z.string()");
    expect(Object.keys((await loadSchemaModule(code)).GET)).toEqual(["query", "body", "json"]);
  });
});

/** The reasons of the schemas refused in a POST endpoint with `validate`, after `preamble`. */
function extractReasons(validate: string, preamble = "") {
  return renderSchemas(`
    import { z } from "zod";
    ${preamble}
    export default defineEndpoint({ method: "POST", validate: ${validate}, handler: () => null });
  `).reasons;
}

/** The unread endpoints and records of a record mounted at `/api`. */
function extractUnreadEndpoints(code: string) {
  return renderSchemas(`import { item, admin, definition } from "~~/shared/endpoints";\n${code}`, {
    route: "/api",
    record: true,
  }).extraction.unread;
}

/** The text at each offset of `code`, up to the next comma or line break. */
function getSnippetsAt(code: string, offsets: readonly number[]) {
  return offsets.map((offset) => code.slice(offset).split(/[,\n]/)[0]);
}

function toOperationLine({ method, path }: { method: string; path: string }): string {
  return `${method} ${path}`;
}
