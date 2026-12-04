import type { StandardSchemaV1 } from "@standard-schema/spec";
import { toStandardJsonSchema } from "@valibot/to-json-schema";
import { scope, type } from "arktype";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { defineEndpoint } from "../../src/index.ts";
import { OPENAPI_REF_KEY, generateOpenAPIDocument } from "../../src/openapi/index.ts";
import type {
  GeneratedOpenAPIDocument,
  OpenAPIGeneratorConfig,
  OpenAPIRouteEntry,
} from "../../src/openapi/index.ts";
import { resolvePointer } from "../../src/openapi/pointer.ts";
import { openAPIErrors } from "./oas-validator.ts";

declare global {
  interface ArkEnv {
    meta(): { openapiRef?: string };
  }
}

const info = { title: "Tracker", version: "1.0.0" };
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

async function generate(
  entries: OpenAPIRouteEntry[],
  config: Partial<OpenAPIGeneratorConfig> = {},
): Promise<GeneratedOpenAPIDocument> {
  const result = await generateOpenAPIDocument(entries, {
    document: { info },
    diagnostics: { "missing-response": "off" },
    ...config,
  });
  expect(openAPIErrors(result.document)).toEqual([]);
  return result;
}

const valibot: OpenAPIGeneratorConfig["jsonSchema"] = {
  valibot: (schema) => toStandardJsonSchema(schema as v.GenericSchema),
};

const userBody = { type: "object", properties: { id: { type: "string" } }, required: ["id"] };

function post(body: StandardSchemaV1) {
  return defineEndpoint({ method: "POST", validate: { body }, handler: () => null });
}

describe("components", () => {
  it("exposes the metadata key", () => {
    expect(OPENAPI_REF_KEY).toBe("openapiRef");
  });

  it("hoists a marked top-level schema of every vendor", async () => {
    const { document, diagnostics } = await generate(
      [
        { route: "/zod", handler: post(z.object({ id: z.string() }).meta({ openapiRef: "User" })) },
        {
          route: "/valibot",
          handler: post(
            v.pipe(v.object({ id: v.string() }), v.metadata({ [OPENAPI_REF_KEY]: "User" })),
          ),
        },
        {
          route: "/arktype",
          handler: post(type({ id: "string" }).configure({ openapiRef: "User" })),
        },
      ],
      { jsonSchema: valibot },
    );
    for (const path of ["/zod", "/valibot", "/arktype"]) {
      expect(document.paths![path]!.post!.requestBody).toEqual({
        required: true,
        content: { "application/json": { schema: ref("User") } },
      });
    }
    expect(document.components!.schemas!.User).toEqual(userBody);
    expect(diagnostics).toEqual([]);
  });

  it("hoists marked properties, array items and union members, each use a reference", async () => {
    const User = z.object({ id: z.string() }).meta({ openapiRef: "User" });
    const endpoint = post(
      z.object({
        author: User,
        reviewer: User,
        watchers: z.array(User),
        owner: z.union([User, z.null()]),
      }),
    );
    const { document, diagnostics } = await generate([{ route: "/issues", handler: endpoint }]);
    expect(document.paths!["/issues"]!.post!.requestBody).toEqual({
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: {
              author: ref("User"),
              reviewer: ref("User"),
              watchers: { type: "array", items: ref("User") },
              owner: { anyOf: [ref("User"), { type: "null" }] },
            },
            required: ["author", "reviewer", "watchers", "owner"],
          },
        },
      },
    });
    expect(document.components!.schemas!.User).toEqual(userBody);
    expect(diagnostics).toEqual([]);
  });

  it("hoists components nested in components", async () => {
    const Address = type({ city: "string" }).configure({ openapiRef: "Address" });
    const User = type({ address: Address }).configure({ openapiRef: "User" });
    const { document } = await generate([{ route: "/users", handler: post(type({ user: User })) }]);
    expect(document.components!.schemas).toEqual({
      Address: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
      HTTPError: expect.any(Object),
      InternalServerError: expect.any(Object),
      User: { type: "object", properties: { address: ref("Address") }, required: ["address"] },
      ValidationError: expect.any(Object),
    });
  });

  it("names the component of a schema marked by a sibling of its reference", async () => {
    const endpoint = defineEndpoint({
      method: "GET",
      raw: {
        response: {
          200: {
            "application/x-ndjson": {
              type: "object",
              properties: { tag: { $ref: "#/$defs/T", openapiRef: "Tag", description: "Tag" } },
              $defs: { T: { type: "string" } },
            },
          },
        },
      },

      handler: () => new ReadableStream(),
    });
    const { document } = await generate([{ route: "/events", handler: endpoint }]);
    expect(document.paths!["/events"]!.get!.responses!["200"]).toEqual({
      content: {
        "application/x-ndjson": {
          itemSchema: {
            type: "object",
            properties: { tag: { ...ref("Tag"), description: "Tag" } },
          },
        },
      },
    });
    expect(document.components!.schemas!.Tag).toEqual({ type: "string" });
  });

  describe("recursive schemas", () => {
    const tree = {
      type: "object",
      properties: { name: { type: "string" }, children: { type: "array", items: ref("Node") } },
      required: ["name", "children"],
    };

    it("reference their own component, from zod", async () => {
      const Node: z.ZodType = z
        .object({
          name: z.string(),
          get children() {
            return z.array(Node);
          },
        })
        .meta({ openapiRef: "Node" });
      const { document } = await generate([
        { route: "/root", handler: post(Node) },
        { route: "/nested", handler: post(z.object({ tree: Node })) },
      ]);
      expect(document.paths!["/root"]!.post!.requestBody).toMatchObject({
        content: { "application/json": { schema: ref("Node") } },
      });
      expect(document.paths!["/nested"]!.post!.requestBody).toMatchObject({
        content: {
          "application/json": {
            schema: { type: "object", properties: { tree: ref("Node") }, required: ["tree"] },
          },
        },
      });
      expect(document.components!.schemas!.Node).toEqual(tree);
    });

    it("reference their own component, from valibot", async () => {
      const Node: v.GenericSchema = v.pipe(
        v.object({ name: v.string(), children: v.array(v.lazy(() => Node)) }),
        v.metadata({ openapiRef: "Node" }),
      );
      const { document, diagnostics } = await generate(
        [{ route: "/nested", handler: post(v.object({ tree: Node })) }],
        { jsonSchema: valibot },
      );
      const schema = document.paths!["/nested"]!.post!.requestBody;
      expect(schema).toEqual({
        required: true,
        content: {
          "application/json": {
            schema: { type: "object", properties: { tree: ref("Node") }, required: ["tree"] },
          },
        },
      });
      expect(document.components!.schemas!.Node).toEqual(tree);
      expect(diagnostics).toEqual([]);
    });

    it("carry the unmarked definitions they cycle through, from arktype", async () => {
      const Node = scope({ node: { name: "string", children: "node[]" } })
        .export()
        .node.configure({ openapiRef: "Node" });
      const { document, diagnostics } = await generate([
        { route: "/nested", handler: post(type({ tree: Node })) },
      ]);
      const component = document.components!.schemas!.Node as Record<string, any>;
      expect(component).toMatchObject({
        type: "object",
        properties: { name: { type: "string" } },
      });
      expect(JSON.stringify(component)).not.toContain("openapiRef");
      const pointer = component.properties.children.$ref as string;
      expect(pointer).toMatch(/^#\/components\/schemas\/Node\/\$defs\/[\w]+$/);
      const array = component.$defs[pointer.split("/").at(-1)!];
      expect(array).toMatchObject({ type: "array", items: { $ref: expect.any(String) } });
      expect(array.items.$ref).toMatch(/^#\/components\/schemas\/Node\/\$defs\/[\w]+$/);
      const body = document.paths!["/nested"]!.post!.requestBody!;
      expect(JSON.stringify(body)).toContain('"$ref":"#/components/schemas/Node"');
      expect(diagnostics).toEqual([]);
    });

    it("carry an unmarked recursive root into a component referring to it", async () => {
      const Folder: z.ZodType = z.object({
        get files() {
          return z.array(
            z
              .object({
                get folder() {
                  return Folder;
                },
              })
              .meta({ openapiRef: "File" }),
          );
        },
      });
      const { document } = await generate([{ route: "/folders", handler: post(Folder) }]);
      const at = "#/paths/~1folders/post/requestBody/content/application~1json/schema";
      expect(document.paths!["/folders"]!.post!.requestBody).toMatchObject({
        content: {
          "application/json": {
            schema: { properties: { files: { type: "array", items: ref("File") } } },
          },
        },
      });
      expect(JSON.stringify(document.paths)).not.toContain(`${at}/`);
      expect(document.components!.schemas!.File).toEqual({
        type: "object",
        properties: { folder: { $ref: "#/components/schemas/File/$defs/root" } },
        required: ["folder"],
        $defs: {
          root: {
            type: "object",
            properties: { files: { type: "array", items: ref("File") } },
            required: ["files"],
          },
        },
      });
    });
  });

  describe("directions", () => {
    const User = z.object({ id: z.string() }).meta({ openapiRef: "User" });
    const Users = z.array(User).meta({ openapiRef: "Users" });

    it("share one component when input and output agree", async () => {
      const User = type({ id: "string" }).configure({ openapiRef: "User" });
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: User, response: User },

        handler: () => ({ id: "a" }),
      });
      const { document } = await generate([{ route: "/users", handler: endpoint }]);
      const op = document.paths!["/users"]!.post!;
      expect(op.requestBody).toMatchObject({
        content: { "application/json": { schema: ref("User") } },
      });
      expect(op.responses!["200"]).toEqual({
        content: { "application/json": { schema: ref("User") } },
      });
      expect(document.components!.schemas!.User).toEqual(userBody);
    });

    it("split into Input and Output components when they differ, with what refers to them", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Users, response: Users },

        handler: () => [],
      });
      const { document, diagnostics } = await generate([{ route: "/users", handler: endpoint }]);
      const op = document.paths!["/users"]!.post!;
      expect(op.requestBody).toMatchObject({
        content: { "application/json": { schema: ref("UsersInput") } },
      });
      expect(op.responses!["200"]).toEqual({
        content: { "application/json": { schema: ref("UsersOutput") } },
      });
      const schemas = document.components!.schemas!;
      expect(schemas.UserInput).toEqual(userBody);
      expect(schemas.UserOutput).toEqual({ ...userBody, additionalProperties: false });
      expect(schemas.UsersInput).toEqual({ type: "array", items: ref("UserInput") });
      expect(schemas.UsersOutput).toEqual({ type: "array", items: ref("UserOutput") });
      expect(schemas).not.toHaveProperty("User");
      expect(schemas).not.toHaveProperty("Users");
      expect(diagnostics).toEqual([]);
    });

    it("keep one component for a single direction", async () => {
      const { document } = await generate([{ route: "/users", handler: post(Users) }]);
      expect(document.components!.schemas).toMatchObject({
        User: userBody,
        Users: { type: "array", items: ref("User") },
      });
    });
  });

  describe("conflicts", () => {
    const First = z.object({ id: z.string() }).meta({ openapiRef: "User" });
    const Second = z.object({ name: z.string() }).meta({ openapiRef: "User" });

    it("keep the first schema of a name and report the others", async () => {
      const result = await generate([
        { route: "/a", handler: post(First) },
        { route: "/b", handler: post(Second) },
      ]);
      expect(result.document.components!.schemas!.User).toEqual(userBody);
      expect(result.document.paths!["/b"]!.post!.requestBody).toMatchObject({
        content: { "application/json": { schema: ref("User") } },
      });
      expect(result.diagnostics).toEqual([
        {
          code: "component-conflict",
          severity: "error",
          route: "/b",
          method: "POST",
          pointer: "/paths/~1b/post/requestBody/content/application~1json/schema",
          message: expect.stringContaining("'User'"),
        },
      ]);
    });

    it("are silenced by a base component of the same name, which wins", async () => {
      const result = await generate(
        [
          { route: "/a", handler: post(First) },
          { route: "/b", handler: post(Second) },
          {
            route: "/c",
            handler: defineEndpoint({
              method: "GET",
              validate: { response: First },

              handler: () => ({ id: "a" }),
            }),
          },
        ],
        { document: { info, components: { schemas: { User: { type: "object" } } } } },
      );
      expect(result.document.components!.schemas!.User).toEqual({ type: "object" });
      expect(result.document.paths!["/c"]!.get!.responses!["200"]).toEqual({
        content: { "application/json": { schema: ref("User") } },
      });
      expect(result.diagnostics).toEqual([]);
    });

    it("are reported between a name and the split variant of another", async () => {
      const Input = z.object({ other: z.string() }).meta({ openapiRef: "UserInput" });
      const result = await generate([
        {
          route: "/a",
          handler: defineEndpoint({
            method: "POST",
            validate: { body: First, response: First },

            handler: () => ({ id: "a" }),
          }),
        },
        { route: "/b", handler: post(Input) },
      ]);
      expect(result.document.components!.schemas!.UserInput).toEqual(userBody);
      expect(result.diagnostics.map((d) => [d.code, d.route, d.message])).toEqual([
        [
          "component-conflict",
          "/b",
          "component 'UserInput' names both this schema and the input of 'User', which POST /a documents first with an input and an output that differ",
        ],
      ]);
    });

    it("are reported between a manual name and the split variant of another", async () => {
      const result = await generate(
        [
          {
            route: "/a",
            handler: defineEndpoint({
              method: "POST",
              validate: { body: First, response: First },

              handler: () => ({ id: "a" }),
            }),
          },
        ],
        { document: { info, components: { schemas: { UserInput: { type: "string" } } } } },
      );
      expect(result.document.components!.schemas!.UserInput).toEqual({ type: "string" });
      expect(result.diagnostics.map((d) => [d.code, d.route, d.message])).toEqual([
        [
          "component-conflict",
          "/a",
          "component 'UserInput' names both a manual schema and the input of 'User', which this operation documents with an input and an output that differ",
        ],
      ]);
    });

    it("are dropped when a layer replaces the conflicting schema", async () => {
      const replaced = defineEndpoint({
        method: "POST",
        openapi: {
          requestBody: { content: { "application/json": { schema: { type: "object" } } } },
        },
        validate: { body: Second },

        handler: () => null,
      });
      const result = await generate([
        { route: "/a", handler: post(First) },
        { route: "/b", handler: replaced },
      ]);
      expect(result.diagnostics).toEqual([]);
    });
  });

  it("inlines a schema whose name is not a valid component key, reporting it", async () => {
    const result = await generate([
      { route: "/a", handler: post(z.object({ id: z.string() }).meta({ openapiRef: "My User" })) },
    ]);
    expect(result.document.paths!["/a"]!.post!.requestBody).toEqual({
      required: true,
      content: { "application/json": { schema: userBody } },
    });
    expect(result.document.components!.schemas).not.toHaveProperty("My User");
    expect(result.diagnostics).toEqual([
      {
        code: "component-name-invalid",
        severity: "error",
        route: "/a",
        method: "POST",
        pointer: "/paths/~1a/post/requestBody/content/application~1json/schema",
        message: expect.stringContaining("'My User'"),
      },
    ]);
  });

  it("references marked parameter properties", async () => {
    const Status = z.enum(["open", "closed"]).meta({ openapiRef: "Status" });
    const endpoint = defineEndpoint({
      method: "GET",
      validate: {
        params: z.object({ id: z.string().meta({ openapiRef: "IssueId" }) }),
        query: z
          .object({ status: Status, previous: Status.optional() })
          .meta({ openapiRef: "Query" }),
        headers: z.object({ "x-status": Status }),
      },

      handler: () => [],
    });
    const { document, diagnostics } = await generate([{ route: "/issues/:id", handler: endpoint }]);
    expect(document.paths!["/issues/{id}"]!.get!.parameters).toEqual([
      { name: "id", in: "path", required: true, schema: ref("IssueId") },
      { name: "status", in: "query", required: true, schema: ref("Status") },
      { name: "previous", in: "query", schema: ref("Status") },
      { name: "x-status", in: "header", required: true, schema: ref("Status") },
    ]);
    expect(document.components!.schemas).toMatchObject({
      IssueId: { type: "string" },
      Status: { type: "string", enum: ["open", "closed"] },
    });
    expect(document.components!.schemas).not.toHaveProperty("Query");
    expect(diagnostics).toEqual([]);
  });

  it("references marked stream item schemas", async () => {
    const event = {
      type: "object",
      properties: { n: { type: "integer" } },
      openapiRef: "Event",
    };
    const endpoint = defineEndpoint({
      method: "POST",
      raw: {
        body: { "application/jsonl": event },
        response: { 200: { "text/event-stream": event, "application/json": event } },
      },

      handler: () => new ReadableStream(),
    });
    const { document } = await generate([{ route: "/events", handler: endpoint }]);
    const op = document.paths!["/events"]!.post!;
    expect(op.requestBody).toMatchObject({
      content: { "application/jsonl": { itemSchema: ref("Event") } },
    });
    expect(op.responses!["200"]).toEqual({
      content: {
        "text/event-stream": { itemSchema: ref("Event") },
        "application/json": { schema: ref("Event") },
      },
    });
    expect(document.components!.schemas!.Event).toEqual({
      type: "object",
      properties: { n: { type: "integer" } },
    });
  });

  describe("local references", () => {
    function rawPost(schema: Record<string, unknown>) {
      return defineEndpoint({
        method: "POST",
        raw: { body: { "application/json": schema } },

        handler: () => null,
      });
    }

    it("resolve an anchor inside the component", async () => {
      const tagged = { type: "string" };
      const Thing = {
        openapiRef: "Thing",
        type: "object",
        properties: { a: { $ref: "#tag" } },
        $defs: { Tag: { $anchor: "tag", ...tagged } },
      };

      const { document, diagnostics } = await generate([{ route: "/a", handler: rawPost(Thing) }]);

      const component = document.components!.schemas!.Thing as Record<string, any>;
      const pointer = decodeURI(component.properties.a.$ref.slice(1));
      expect(pointer).toBe("/components/schemas/Thing/$defs/Tag");
      expect(resolvePointer(document, { pointer })).toEqual(tagged);
      expect(diagnostics).toEqual([]);
    });

    it("leave out a reference resolving to nothing, keeping its siblings", async () => {
      const Thing = {
        openapiRef: "Thing",
        type: "object",
        properties: { a: { $ref: "#/$defs/nope", type: "string" } },
      };

      const { document, diagnostics } = await generate([{ route: "/a", handler: rawPost(Thing) }]);

      expect(document.components!.schemas!.Thing).toEqual({
        type: "object",
        properties: { a: { type: "string" } },
      });
      expect(diagnostics).toEqual([
        {
          code: "schema-ref-unresolved",
          severity: "warning",
          route: "/a",
          method: "POST",
          pointer: "/paths/~1a/post/requestBody/content/application~1json/schema",
          message:
            "the schema references '#/$defs/nope', which resolves to nothing: the reference is left out",
        },
      ]);
    });
  });

  it("emits only the components still referenced after the layers", async () => {
    const endpoint = defineEndpoint({
      method: "POST",
      openapi: { requestBody: { content: { "application/json": { schema: { type: "object" } } } } },
      validate: { body: z.object({ id: z.string() }).meta({ openapiRef: "User" }) },

      handler: () => null,
    });
    const { document } = await generate([{ route: "/a", handler: endpoint }]);
    expect(Object.keys(document.components!.schemas!)).toEqual([
      "HTTPError",
      "InternalServerError",
      "ValidationError",
    ]);
  });

  it("passes the metadata key to the schema hook", async () => {
    const seen: unknown[] = [];
    await generate(
      [{ route: "/a", handler: post(z.object({ id: z.string() }).meta({ openapiRef: "User" })) }],
      {
        hooks: { schema: (schema) => void seen.push(schema.openapiRef) },
      },
    );
    expect(seen).toEqual(["User"]);
  });
});
