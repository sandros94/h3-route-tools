import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { extractInputSchemas } from "../../../src/nuxt/schemas/extract.ts";
import { getRefusedSchemas, renderSchemaModule } from "../../../src/nuxt/schemas/render.ts";

const FILE = "/app/server/api/x.ts";

describe("extractInputSchemas", () => {
  it("keeps the input schemas and what they reference, never the handler or the responses", () => {
    const { code, refused } = renderSchemas(`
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

  it("records the source of each top-level declaration by its start, never a refused or ambient one", () => {
    const code = [
      'import { z } from "zod";',
      "const Title = z.string(), Limit = 10;",
      "let draft = 1;",
      "export const Slug = z.string();",
      "function make() { return z.string(); }",
      "type Shape = { a: string };",
      "interface Meta { b: string }",
      "enum Level { Low }",
      "class Store {}",
      "declare const products: string[];",
      'export default defineEndpoint({ method: "POST", handler: () => null });',
    ].join("\n");

    const { units } = extractInputSchemas(code, FILE, { route: "/api/x" });

    expect(units).toEqual(
      new Map([
        [code.indexOf("Title ="), "const Title = z.string();"],
        [code.indexOf("Limit ="), "const Limit = 10;"],
        [code.indexOf("draft ="), "let draft = 1;"],
        [code.indexOf("Slug ="), "const Slug = z.string();"],
        [code.indexOf("function make"), "function make() { return z.string(); }"],
        [code.indexOf("type Shape"), "type Shape = { a: string };"],
        [code.indexOf("interface Meta"), "interface Meta { b: string }"],
        [code.indexOf("enum Level"), "enum Level { Low }"],
      ]),
    );
  });

  it("keeps a value and a type of the same name apart", async () => {
    const { code } = renderSchemas(`
      import { z } from "zod";
      const Body = z.object({ title: z.string() });
      type Body = z.infer<typeof Body>;
      export default defineEndpoint({ method: "POST", validate: { body: Body }, handler: () => null });
    `);

    const schemas = await loadSchemaModule(code);
    const body = schemas.POST.body["application/json"];

    expect(code).toContain("const Body = z.object({ title: z.string() });");
    expect(code).not.toContain("type Body");
    expect(await body["~standard"].validate({ title: "a" })).toEqual({ value: { title: "a" } });
  });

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
    expect(extractReasons("validate", 'import { validate } from "~~/shared/validate";')).toEqual(
      Array(4).fill("`validate` is not an object literal"),
    );
    expect(extractReasons("{ ...shared }", "const shared = {};")[0]).toBe(
      "`validate` has a spread or a computed key",
    );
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

  it("refuses a binding the file reassigns at the top level, by any pattern, never a local of the same name", () => {
    const reassigned = ["`Body` is reassigned at the top level"];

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

  it("reads an ambient declaration as a name the file does not declare", () => {
    const { code, globals, refused } = renderSchemas(`
      import { z } from "zod";
      declare const products: [string, ...string[]];
      export default defineEndpoint({ method: "POST", validate: { body: z.enum(products) }, handler: () => null });
    `);

    expect(refused).toEqual([]);
    expect([...globals.keys()]).toEqual(["products"]);
    expect(code).not.toContain("declare const");
  });

  it("checks no constant of the global object, no type and no name the file reads with `typeof`", () => {
    const { code, globals } = renderSchemas(`
      import { z } from "zod";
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

  it("layers the shared schemas of a multi-method endpoint under each method, the own ones first, and keeps them under ALL", async () => {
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
  });

  it("adds no ALL operation when the methods share no params, query or headers", () => {
    const { extraction } = renderSchemas(`
      import { z } from "zod";
      export default defineEndpoint({
        validate: { response: z.object({}) },
        get: { validate: { query: z.object({ q: z.string() }) }, handler: () => null },
      });
    `);

    expect(
      extraction.operations.map(({ method, slots }) => [method, slots.map(({ part }) => part)]),
    ).toEqual([["GET", ["query"]]]);
  });

  it("refuses a method's own query, headers and body when its validate or itself cannot be read", () => {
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
  });

  it("refuses the params, query and headers of every method when the shared validate cannot be read", () => {
    const { extraction } = renderSchemas(`
      import { sharedValidate } from "~~/shared/validate";
      export default defineEndpoint({ validate: sharedValidate, get: { handler: () => null } });
    `);

    expect(
      extraction.operations.map(({ method, slots }) => [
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

  it("refuses a whole body map with a spread", () => {
    expect(
      renderSchemas(`
        import { z } from "zod";
        export default defineEndpoint({ method: "POST", validate: { body: { "application/json": z.string(), ...more } }, handler: () => null });
      `).reasons,
    ).toEqual(["`body` has a spread or a computed key"]);
  });

  it("refuses the body keys defineEndpoint refuses, with its hint", () => {
    const wildcard = "`*` stands only for a whole subtype (type/*) or for both (*/*)";

    const { reasons } = renderSchemas(`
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

    expect(reasons).toEqual([
      `\`body\` has a key that is not a media type: ${wildcard}`,
      `\`body\` has a key that is not a media type: ${wildcard}`,
      "`body` has a key that is not a media type",
      "`body` has a key that is not a media type: declare it lowercase",
    ]);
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

  it("reads no operation from a default export that is no `defineEndpoint` call with a definition", () => {
    const empty = { operations: [], units: new Map(), unread: [] };

    expect(renderSchemas("export default defineEndpoint();").extraction).toEqual(empty);
    expect(
      renderSchemas("export default defineEndpoints();", { route: "/api", record: true })
        .extraction,
    ).toEqual(empty);
    expect(
      renderSchemas(
        'export default defineEndpoints({ "/x": defineEndpoint({ method: "GET", handler: () => null }) });',
      ).extraction,
    ).toEqual(empty);
    expect(
      renderSchemas("export default defineHandler(() => null);").extraction.operations,
    ).toEqual([]);
  });

  it("points each schema and endpoint it cannot read at its place in the file", () => {
    const record = `import { item, admin } from "~~/shared/endpoints";
export default defineEndpoints({
  "/items": defineEndpoint(item),
  "/users/": admin,
});
`;
    const endpoint = `import { patchValidate } from "~~/shared/validate";
let Body = z.object({});
Body = z.object({ id: z.string() });
export default defineEndpoint({
  validate: { query: patchValidate, body: Body },
  handler: () => null,
});
`;

    const { extraction } = renderSchemas(record, { route: "/api", record: true });
    const { refused } = renderSchemas(endpoint);

    expect(
      getSnippetsAt(
        record,
        extraction.unread.map(({ at }) => at),
      ),
    ).toEqual(["item)", "admin"]);
    expect(
      getSnippetsAt(
        endpoint,
        refused.map(({ at }) => at),
      ),
    ).toEqual(["Body }"]);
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

  it("reads method keys as own keys only", () => {
    const { extraction } = renderSchemas(`
      export default defineEndpoint({ toString: {}, get: { handler: () => null } });
    `);

    expect(extraction.operations.map(({ method }) => method)).toEqual(["GET"]);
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
