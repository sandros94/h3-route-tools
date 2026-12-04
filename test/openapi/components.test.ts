import type { StandardSchemaV1 } from "@standard-schema/spec";
import { scope, type } from "arktype";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { defineEndpoint } from "../../src/index.ts";
import { OPENAPI_REF_KEY } from "../../src/openapi/index.ts";
import { createGenerator, info } from "./generator.ts";
import { toValibotJsonSchema } from "./valibot.ts";

declare global {
  interface ArkEnv {
    meta(): { openapiRef?: string };
  }
}

const generate = createGenerator({ diagnostics: { "missing-response": "off" } });

const userSchema = { type: "object", properties: { id: { type: "string" } }, required: ["id"] };

describe("components", () => {
  it("exposes the metadata key", () => {
    expect(OPENAPI_REF_KEY).toBe("openapiRef");
  });

  it("hoists a marked top-level schema of every vendor", async () => {
    const { document, diagnostics } = await generate(
      [
        {
          route: "/zod",
          handler: definePost(z.object({ id: z.string() }).meta({ openapiRef: "User" })),
        },
        {
          route: "/valibot",
          handler: definePost(
            v.pipe(v.object({ id: v.string() }), v.metadata({ [OPENAPI_REF_KEY]: "User" })),
          ),
        },
        {
          route: "/arktype",
          handler: definePost(type({ id: "string" }).configure({ openapiRef: "User" })),
        },
      ],
      { jsonSchema: { valibot: toValibotJsonSchema } },
    );

    for (const path of ["/zod", "/valibot", "/arktype"]) {
      expect(document.paths![path]!.post!.requestBody).toEqual({
        required: true,
        content: { "application/json": { schema: toRef("User") } },
      });
    }
    expect(document.components!.schemas!.User).toEqual(userSchema);
    expect(diagnostics).toEqual([]);
  });

  it("hoists marked properties, array items and union members, each use a reference", async () => {
    const User = z.object({ id: z.string() }).meta({ openapiRef: "User" });
    const endpoint = definePost(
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
              author: toRef("User"),
              reviewer: toRef("User"),
              watchers: { type: "array", items: toRef("User") },
              owner: { anyOf: [toRef("User"), { type: "null" }] },
            },
            required: ["author", "reviewer", "watchers", "owner"],
          },
        },
      },
    });
    expect(document.components!.schemas!.User).toEqual(userSchema);
    expect(diagnostics).toEqual([]);
  });

  it("hoists components nested in components", async () => {
    const Address = type({ city: "string" }).configure({ openapiRef: "Address" });
    const User = type({ address: Address }).configure({ openapiRef: "User" });

    const { document } = await generate([
      { route: "/users", handler: definePost(type({ user: User })) },
    ]);

    expect(document.components!.schemas).toEqual({
      Address: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
      HTTPError: expect.any(Object),
      InternalServerError: expect.any(Object),
      User: { type: "object", properties: { address: toRef("Address") }, required: ["address"] },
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
            properties: { tag: { ...toRef("Tag"), description: "Tag" } },
          },
        },
      },
    });
    expect(document.components!.schemas!.Tag).toEqual({ type: "string" });
  });

  describe("recursive schemas", () => {
    const tree = {
      type: "object",
      properties: { name: { type: "string" }, children: { type: "array", items: toRef("Node") } },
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
        { route: "/root", handler: definePost(Node) },
        { route: "/nested", handler: definePost(z.object({ tree: Node })) },
      ]);

      expect(document.paths!["/root"]!.post!.requestBody).toMatchObject({
        content: { "application/json": { schema: toRef("Node") } },
      });
      expect(document.paths!["/nested"]!.post!.requestBody).toMatchObject({
        content: {
          "application/json": {
            schema: { type: "object", properties: { tree: toRef("Node") }, required: ["tree"] },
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
        [{ route: "/nested", handler: definePost(v.object({ tree: Node })) }],
        { jsonSchema: { valibot: toValibotJsonSchema } },
      );

      expect(document.paths!["/nested"]!.post!.requestBody).toEqual({
        required: true,
        content: {
          "application/json": {
            schema: { type: "object", properties: { tree: toRef("Node") }, required: ["tree"] },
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
        { route: "/nested", handler: definePost(type({ tree: Node })) },
      ]);

      const component = document.components!.schemas!.Node as Record<string, any>;
      expect(component).toMatchObject({
        type: "object",
        properties: { name: { type: "string" } },
      });
      expect(JSON.stringify(component)).not.toContain("openapiRef");

      const pointer = component.properties.children.$ref as string;
      expect(pointer).toMatch(/^#\/components\/schemas\/Node\/\$defs\/[\w]+$/);

      const childrenDef = component.$defs[pointer.split("/").at(-1)!];
      expect(childrenDef).toMatchObject({ type: "array", items: { $ref: expect.any(String) } });
      expect(childrenDef.items.$ref).toMatch(/^#\/components\/schemas\/Node\/\$defs\/[\w]+$/);

      expect(JSON.stringify(document.paths!["/nested"]!.post!.requestBody!)).toContain(
        '"$ref":"#/components/schemas/Node"',
      );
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

      const { document } = await generate([{ route: "/folders", handler: definePost(Folder) }]);

      expect(document.paths!["/folders"]!.post!.requestBody).toMatchObject({
        content: {
          "application/json": {
            schema: { properties: { files: { type: "array", items: toRef("File") } } },
          },
        },
      });
      expect(JSON.stringify(document.paths)).not.toContain(
        "#/paths/~1folders/post/requestBody/content/application~1json/schema/",
      );
      expect(document.components!.schemas!.File).toEqual({
        type: "object",
        properties: { folder: { $ref: "#/components/schemas/File/$defs/root" } },
        required: ["folder"],
        $defs: {
          root: {
            type: "object",
            properties: { files: { type: "array", items: toRef("File") } },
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
      const ArkUser = type({ id: "string" }).configure({ openapiRef: "User" });
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: ArkUser, response: ArkUser },

        handler: () => ({ id: "a" }),
      });

      const { document } = await generate([{ route: "/users", handler: endpoint }]);

      const operation = document.paths!["/users"]!.post!;
      expect(operation.requestBody).toMatchObject({
        content: { "application/json": { schema: toRef("User") } },
      });
      expect(operation.responses!["200"]).toEqual({
        content: { "application/json": { schema: toRef("User") } },
      });
      expect(document.components!.schemas!.User).toEqual(userSchema);
    });

    it("split into Input and Output components when they differ, with what refers to them", async () => {
      const endpoint = defineEndpoint({
        method: "POST",
        validate: { body: Users, response: Users },

        handler: () => [],
      });

      const { document, diagnostics } = await generate([{ route: "/users", handler: endpoint }]);

      const operation = document.paths!["/users"]!.post!;
      expect(operation.requestBody).toMatchObject({
        content: { "application/json": { schema: toRef("UsersInput") } },
      });
      expect(operation.responses!["200"]).toEqual({
        content: { "application/json": { schema: toRef("UsersOutput") } },
      });

      const schemas = document.components!.schemas!;
      expect(schemas.UserInput).toEqual(userSchema);
      expect(schemas.UserOutput).toEqual({ ...userSchema, additionalProperties: false });
      expect(schemas.UsersInput).toEqual({ type: "array", items: toRef("UserInput") });
      expect(schemas.UsersOutput).toEqual({ type: "array", items: toRef("UserOutput") });
      expect(schemas).not.toHaveProperty("User");
      expect(schemas).not.toHaveProperty("Users");
      expect(diagnostics).toEqual([]);
    });

    it("keep one component for a single direction", async () => {
      const { document } = await generate([{ route: "/users", handler: definePost(Users) }]);

      expect(document.components!.schemas).toMatchObject({
        User: userSchema,
        Users: { type: "array", items: toRef("User") },
      });
    });
  });

  describe("conflicts", () => {
    const First = z.object({ id: z.string() }).meta({ openapiRef: "User" });
    const Second = z.object({ name: z.string() }).meta({ openapiRef: "User" });

    it("keep the first schema of a name and report the others", async () => {
      const { document, diagnostics } = await generate([
        { route: "/a", handler: definePost(First) },
        { route: "/b", handler: definePost(Second) },
      ]);

      expect(document.components!.schemas!.User).toEqual(userSchema);
      expect(document.paths!["/b"]!.post!.requestBody).toMatchObject({
        content: { "application/json": { schema: toRef("User") } },
      });
      expect(diagnostics).toEqual([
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
      const { document, diagnostics } = await generate(
        [
          { route: "/a", handler: definePost(First) },
          { route: "/b", handler: definePost(Second) },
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

      expect(document.components!.schemas!.User).toEqual({ type: "object" });
      expect(document.paths!["/c"]!.get!.responses!["200"]).toEqual({
        content: { "application/json": { schema: toRef("User") } },
      });
      expect(diagnostics).toEqual([]);
    });

    it("are reported between a name and the split variant of another", async () => {
      const Input = z.object({ other: z.string() }).meta({ openapiRef: "UserInput" });

      const { document, diagnostics } = await generate([
        {
          route: "/a",
          handler: defineEndpoint({
            method: "POST",
            validate: { body: First, response: First },

            handler: () => ({ id: "a" }),
          }),
        },
        { route: "/b", handler: definePost(Input) },
      ]);

      expect(document.components!.schemas!.UserInput).toEqual(userSchema);
      expect(diagnostics.map((d) => [d.code, d.route, d.message])).toEqual([
        [
          "component-conflict",
          "/b",
          "component 'UserInput' names both this schema and the input of 'User', which POST /a documents first with an input and an output that differ",
        ],
      ]);
    });

    it("are reported between a manual name and the split variant of another", async () => {
      const { document, diagnostics } = await generate(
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

      expect(document.components!.schemas!.UserInput).toEqual({ type: "string" });
      expect(diagnostics.map((d) => [d.code, d.route, d.message])).toEqual([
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

      const { diagnostics } = await generate([
        { route: "/a", handler: definePost(First) },
        { route: "/b", handler: replaced },
      ]);

      expect(diagnostics).toEqual([]);
    });
  });

  it("inlines a schema whose name is not a valid component key, reporting it", async () => {
    const { document, diagnostics } = await generate([
      {
        route: "/a",
        handler: definePost(z.object({ id: z.string() }).meta({ openapiRef: "My User" })),
      },
    ]);

    expect(document.paths!["/a"]!.post!.requestBody).toEqual({
      required: true,
      content: { "application/json": { schema: userSchema } },
    });
    expect(document.components!.schemas).not.toHaveProperty("My User");
    expect(diagnostics).toEqual([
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
      { name: "id", in: "path", required: true, schema: toRef("IssueId") },
      { name: "status", in: "query", required: true, schema: toRef("Status") },
      { name: "previous", in: "query", schema: toRef("Status") },
      { name: "x-status", in: "header", required: true, schema: toRef("Status") },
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

    const operation = document.paths!["/events"]!.post!;
    expect(operation.requestBody).toMatchObject({
      content: { "application/jsonl": { itemSchema: toRef("Event") } },
    });
    expect(operation.responses!["200"]).toEqual({
      content: {
        "text/event-stream": { itemSchema: toRef("Event") },
        "application/json": { schema: toRef("Event") },
      },
    });
    expect(document.components!.schemas!.Event).toEqual({
      type: "object",
      properties: { n: { type: "integer" } },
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
    const refs: unknown[] = [];

    await generate(
      [
        {
          route: "/a",
          handler: definePost(z.object({ id: z.string() }).meta({ openapiRef: "User" })),
        },
      ],
      {
        hooks: { schema: (schema) => void refs.push(schema.openapiRef) },
      },
    );

    expect(refs).toEqual(["User"]);
  });
});

function toRef(name: string) {
  return { $ref: `#/components/schemas/${name}` };
}

function definePost(body: StandardSchemaV1) {
  return defineEndpoint({ method: "POST", validate: { body }, handler: () => null });
}
