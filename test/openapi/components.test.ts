import { describe, expect, it } from "vitest";

import {
  COMPONENT_NAME,
  OPENAPI_REF_KEY,
  extractComponents,
  resolveComponents,
} from "../../src/openapi/components.ts";
import type {
  ComponentClaim,
  ComponentCollection,
  ComponentReference,
} from "../../src/openapi/components.ts";
import type { SchemaDirection } from "../../src/openapi/json-schema.ts";
import type { SchemaObject } from "../../src/openapi/types.ts";

const stringSchema = { type: "string" };

describe("OPENAPI_REF_KEY", () => {
  it("exposes the metadata key", () => {
    expect(OPENAPI_REF_KEY).toBe("openapiRef");
  });
});

describe("COMPONENT_NAME", () => {
  it("accepts the component keys OpenAPI accepts only", () => {
    expect(["User", "a.b-c_1"].map((name) => COMPONENT_NAME.test(name))).toEqual([true, true]);
    expect(["My User", "a/b", "é", ""].map((name) => COMPONENT_NAME.test(name))).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
});

describe("extractComponents", () => {
  it("replaces a marked subschema with a reference, claiming its body", () => {
    const collection = createCollection();

    const { schema, invalid, unresolved } = extractComponents(
      { type: "object", properties: { user: { ...stringSchema, openapiRef: "User" } } },
      { collection, direction: "output", origin: "/users", at: "/s" },
    );

    expect(schema).toEqual({ type: "object", properties: { user: toRef("User") } });
    expect(invalid).toEqual([]);
    expect(unresolved).toBe(false);
    expect(collection.claims).toEqual([
      { name: "User", direction: "output", body: stringSchema, refs: new Set(), origin: "/users" },
    ]);
    expect(collection.references).toEqual([
      { node: toRef("User"), name: "User", direction: "output", suffix: "" },
    ]);
  });

  it("leaves marks in data keywords and in subschemas with their own $id", () => {
    const collection = createCollection();
    const data = {
      const: mark("A"),
      enum: [mark("B")],
      default: mark("C"),
      examples: [mark("D")],
      example: mark("E"),
    };
    const identified = { $id: "https://example.com/f", ...mark("F") };

    const { schema } = extractComponents(
      { properties: { data, identified } },
      { collection, direction: "input", origin: "/a", at: "/s" },
    );

    expect(schema).toEqual({ properties: { data, identified } });
    expect(collection.claims).toEqual([]);
  });

  it("reads the keys of subschema maps as names, even when they spell a keyword", () => {
    const collection = createCollection();

    const { schema } = extractComponents(
      {
        properties: { example: mark("P") },
        patternProperties: { example: mark("PP") },
        dependentSchemas: { example: mark("D") },
        definitions: { example: mark("F") },
        items: { $defs: { example: mark("S") } },
      },
      { collection, direction: "input", origin: "/a", at: "/s" },
    );

    expect(schema).toEqual({
      properties: { example: toRef("P") },
      patternProperties: { example: toRef("PP") },
      dependentSchemas: { example: toRef("D") },
      definitions: { example: toRef("F") },
      items: { $defs: { example: toRef("S") } },
    });
    expect(collection.claims.map(({ name }) => name)).toEqual(["P", "PP", "D", "F", "S"]);
  });

  it("keeps the name a referenced schema gives itself over the one next to the reference", () => {
    const collection = createCollection();

    const { schema } = extractComponents(
      {
        properties: { tag: { $ref: "#/$defs/T", openapiRef: "Alias" } },
        $defs: { T: mark("Tag") },
      },
      { collection, direction: "input", origin: "/a", at: "/s" },
    );

    expect(schema).toEqual({ properties: { tag: toRef("Tag") } });
    expect(collection.claims.map(({ name }) => name)).toEqual(["Tag"]);
  });

  describe("with a local reference it cannot resolve", () => {
    const refs = {
      missing: { $ref: "#/nope", type: "string" },
      undecodable: { $ref: "#%E0%A4%A" },
      undefined: { $ref: "#/$defs/missing" },
      deep: { $ref: "#/properties/zz" },
      anchor: { $ref: "#nope" },
      external: { $ref: "https://example.com/schema" },
    };

    it("leaves it out at the site of the schema, keeping its siblings and listing it", () => {
      const { schema, dangling, unresolved } = extractComponents(
        { properties: refs, $defs: {} },
        { collection: createCollection(), direction: "input", origin: "/a", at: "/s" },
      );

      expect(schema).toEqual({
        properties: {
          missing: { type: "string" },
          undecodable: {},
          undefined: {},
          deep: {},
          anchor: {},
          external: { $ref: "https://example.com/schema" },
        },
      });
      expect(dangling).toEqual(
        ["#/nope", "#%E0%A4%A", "#/$defs/missing", "#/properties/zz", "#nope"].map((ref) => ({
          keyword: "$ref",
          ref,
        })),
      );
      expect(unresolved).toBe(false);
    });

    it("leaves it out of a component body", () => {
      const collection = createCollection();

      const { schema, dangling } = extractComponents(
        { properties: { a: { $ref: "#/nope", openapiRef: "X" } } },
        { collection, direction: "input", origin: "/a", at: "/s" },
      );

      expect(schema).toEqual({ properties: { a: toRef("X") } });
      expect(collection.claims.map(({ body }) => body)).toEqual([{}]);
      expect(dangling).toEqual([{ keyword: "$ref", ref: "#/nope" }]);
    });

    it("leaves it out of a schema without site, listing it apart from a recursive one", () => {
      const { schema, dangling, unresolved } = extractComponents(
        { properties: { a: refs.missing } },
        { collection: createCollection(), direction: "input", origin: "/a" },
      );

      expect(schema).toEqual({ properties: { a: { type: "string" } } });
      expect(dangling).toEqual([{ keyword: "$ref", ref: "#/nope" }]);
      expect(unresolved).toBe(false);
    });
  });

  describe("with a reference into the schema's own properties", () => {
    const schema = { properties: { a: stringSchema, b: { $ref: "#/properties/a" } } };

    it("rebases it onto the site of the schema", () => {
      const extracted = extractComponents(schema, {
        collection: createCollection(),
        direction: "input",
        origin: "/a",
        at: "/s",
      });

      expect(extracted.schema).toEqual({
        properties: { a: stringSchema, b: { $ref: "#/s/properties/a" } },
      });
    });

    it("inlines it for a schema without site", () => {
      const extracted = extractComponents(schema, {
        collection: createCollection(),
        direction: "input",
        origin: "/a",
      });

      expect(extracted.schema).toEqual({ properties: { a: stringSchema, b: stringSchema } });
    });

    it("carries it into the $defs of a component referring to it, next to its own", () => {
      const collection = createCollection();

      extractComponents(
        {
          properties: {
            a: stringSchema,
            u: {
              openapiRef: "U",
              $defs: { own: { type: "boolean" } },
              properties: { x: { $ref: "#/properties/a" }, y: { $ref: "#/$defs/properties.a" } },
            },
          },
          $defs: { "properties.a": { type: "number" } },
        },
        { collection, direction: "input", origin: "/a", at: "/s" },
      );

      expect(collection.claims.map(({ body }) => body)).toEqual([
        {
          $defs: {
            "own": { type: "boolean" },
            "properties.a": stringSchema,
            "properties.a_2": { type: "number" },
          },
          properties: {
            x: toRef("U/$defs/properties.a"),
            y: toRef("U/$defs/properties.a_2"),
          },
        },
      ]);
    });
  });
});

describe("resolveComponents", () => {
  it("splits a name whose input and output differ, and the names referring to it", () => {
    const collection: ComponentCollection<string> = {
      claims: [
        createClaim("A", "input", { a: 1 }, { refs: ["B"] }),
        createClaim("A", "output", { a: 1 }, { refs: ["B"] }),
        createClaim("B", "input", { b: 1 }, { refs: ["C"] }),
        createClaim("B", "output", { b: 1 }, { refs: ["C"] }),
        createClaim("C", "input", { c: 1 }),
        createClaim("C", "output", { c: 2 }),
      ],
      references: [createReference("A", "input"), createReference("A", "output", "/$defs/x")],
    };

    const { schemas, conflicts } = resolveComponents(collection, { manual: [] });

    expect([...schemas.keys()]).toEqual([
      "AInput",
      "AOutput",
      "BInput",
      "BOutput",
      "CInput",
      "COutput",
    ]);
    expect(conflicts).toEqual([]);
    expect(collection.references.map(({ node }) => node)).toEqual([
      toRef("AInput"),
      toRef("AOutput/$defs/x"),
    ]);
  });

  it("compares the first input and output of a name, whatever their order", () => {
    const collection: ComponentCollection<string> = {
      claims: [createClaim("User", "output", { o: 1 }), createClaim("User", "input", { i: 1 })],
      references: [],
    };

    const { schemas } = resolveComponents(collection, { manual: [] });

    expect([...schemas]).toEqual([
      ["UserOutput", { o: 1 }],
      ["UserInput", { i: 1 }],
    ]);
  });

  it("keeps the first claim of a name, reporting each later origin claiming another body once", () => {
    const collection: ComponentCollection<string> = {
      claims: [
        createClaim("User", "input", { a: 1 }, { origin: "a" }),
        createClaim("User", "input", { b: 1 }, { origin: "b" }),
        createClaim("User", "input", { c: 1 }, { origin: "b" }),
        createClaim("Tag", "input", { a: 1 }, { origin: "a" }),
        createClaim("Tag", "input", { b: 1 }, { origin: "b" }),
      ],
      references: [],
    };

    const { schemas, conflicts } = resolveComponents(collection, { manual: [] });

    expect([...schemas]).toEqual([
      ["User", { a: 1 }],
      ["Tag", { a: 1 }],
    ]);
    expect(conflicts).toEqual([
      { name: "User", origin: "b", first: "a" },
      { name: "Tag", origin: "b", first: "a" },
    ]);
  });

  it("names the split claim of a conflict, the first or the conflicting one", () => {
    const firstSplit: ComponentCollection<string> = {
      claims: [
        createClaim("User", "input", { a: 1 }, { origin: "a" }),
        createClaim("User", "output", { b: 1 }, { origin: "a" }),
        createClaim("UserInput", "input", { z: 1 }, { origin: "b" }),
      ],
      references: [],
    };
    const originSplit: ComponentCollection<string> = {
      claims: [
        createClaim("UserInput", "input", { z: 1 }, { origin: "b" }),
        createClaim("User", "input", { a: 1 }, { origin: "a" }),
        createClaim("User", "output", { b: 1 }, { origin: "a" }),
      ],
      references: [],
    };

    const first = resolveComponents(firstSplit, { manual: [] });
    const origin = resolveComponents(originSplit, { manual: ["UserOutput"] });

    expect(first.conflicts).toEqual([
      {
        name: "UserInput",
        origin: "b",
        first: "a",
        split: { name: "User", direction: "input", claim: "first" },
      },
    ]);
    expect([...origin.schemas.keys()]).toEqual(["UserInput"]);
    expect(origin.conflicts).toEqual([
      {
        name: "UserInput",
        origin: "a",
        first: "b",
        split: { name: "User", direction: "input", claim: "origin" },
      },
      {
        name: "UserOutput",
        origin: "a",
        split: { name: "User", direction: "output", claim: "origin" },
      },
    ]);
  });

  it("never generates, splits or reports a manual name", () => {
    const collection: ComponentCollection<string> = {
      claims: [createClaim("Manual", "input", { a: 1 }), createClaim("Manual", "output", { b: 1 })],
      references: [createReference("Manual", "output")],
    };

    const { schemas, conflicts } = resolveComponents(collection, { manual: ["Manual"] });

    expect(schemas.size).toBe(0);
    expect(conflicts).toEqual([]);
    expect(collection.references.map(({ node }) => node)).toEqual([toRef("Manual")]);
  });
});

function mark(name: string) {
  return { ...stringSchema, openapiRef: name };
}

function toRef(name: string) {
  return { $ref: `#/components/schemas/${name}` };
}

function createCollection(): ComponentCollection<string> {
  return { claims: [], references: [] };
}

function createClaim(
  name: string,
  direction: SchemaDirection,
  body: SchemaObject,
  { origin = "o", refs = [] }: { origin?: string; refs?: string[] } = {},
): ComponentClaim<string> {
  return { name, direction, body, refs: new Set(refs), origin };
}

function createReference(
  name: string,
  direction: SchemaDirection,
  suffix = "",
): ComponentReference {
  return { node: {}, name, direction, suffix };
}
