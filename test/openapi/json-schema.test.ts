import { toStandardJsonSchema } from "@valibot/to-json-schema";
import { type } from "arktype";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  convertSchema,
  hasJSONSchema,
  withoutDefaultDialect,
} from "../../src/openapi/json-schema.ts";
import type { VendorJSONSchemaConverters } from "../../src/openapi/json-schema.ts";
import { toValibotJsonSchema } from "./valibot.ts";

describe("hasJSONSchema", () => {
  it("tells native Standard JSON Schema support apart", () => {
    expect(hasJSONSchema(z.object({ id: z.string() }))).toBe(true);
    expect(hasJSONSchema(type({ id: "string" }))).toBe(true);
    expect(hasJSONSchema(v.object({ id: v.string() }))).toBe(false);
  });
});

describe("convertSchema", () => {
  const Issue = z.object({ id: z.string(), done: z.boolean().default(false) });

  it("converts in the given direction, without the 2020-12 $schema", () => {
    expect(convertSchema(Issue, { direction: "input" })).toEqual({
      schema: {
        type: "object",
        properties: { id: { type: "string" }, done: { type: "boolean", default: false } },
        required: ["id"],
      },
    });
    expect(convertSchema(Issue, { direction: "output" })).toMatchObject({
      schema: { required: ["id", "done"], additionalProperties: false },
    });
  });

  it("keeps a $schema of another dialect", () => {
    const draft07 = {
      "~standard": {
        version: 1,
        vendor: "custom",
        jsonSchema: {
          input: () => ({ $schema: "http://json-schema.org/draft-07/schema#", type: "string" }),
          output: () => ({}),
        },
      },
    } as const;

    expect(convertSchema(draft07, { direction: "input" })).toEqual({
      schema: { $schema: "http://json-schema.org/draft-07/schema#", type: "string" },
    });
  });

  it("reports a schema without JSON Schema, unless the converter of its vendor handles it", () => {
    const schema = v.object({ id: v.string() });

    expect(convertSchema(schema, { direction: "input" })).toEqual({ error: "unsupported" });
    expect(
      convertSchema(schema, { direction: "input", converters: { zod: toValibotJsonSchema } }),
    ).toEqual({ error: "unsupported" });
    expect(
      convertSchema(schema, { direction: "input", converters: { valibot: toValibotJsonSchema } }),
    ).toEqual({
      schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    });
    expect(
      convertSchema(schema, { direction: "input", converters: { valibot: () => undefined } }),
    ).toEqual({ error: "unsupported" });
  });

  it("converts through the converter of a vendor before its native support", () => {
    const replaced = convertSchema(Issue, {
      direction: "input",
      converters: { zod: () => toStandardJsonSchema(v.string()) },
    });

    expect(replaced).toEqual({ schema: { type: "string" } });
  });

  it("converts each direction through the Standard JSON Schema the converter returns", () => {
    const Draft = type({ title: "string", done: "boolean = false" });
    const converters: VendorJSONSchemaConverters = {
      arktype: (schema) => {
        const draft = schema as typeof Draft;
        const standard = draft["~standard"];

        return {
          "~standard": {
            ...standard,
            jsonSchema: { ...standard.jsonSchema, input: () => ({ ...draft.toJsonSchema() }) },
          },
        };
      },
    };

    const input = convertSchema(Draft, { direction: "input", converters });
    const output = convertSchema(Draft, { direction: "output", converters });

    expect(input).toMatchObject({
      schema: { properties: { done: { type: "boolean", default: false } }, required: ["title"] },
    });
    expect(output).toMatchObject({ schema: { required: ["done", "title"] } });
  });

  it("converts natively when the converter of its vendor returns undefined", () => {
    const vendors: string[] = [];

    const native = convertSchema(Issue, {
      direction: "input",
      converters: {
        zod: (schema) => {
          vendors.push(schema["~standard"].vendor);

          return undefined;
        },
      },
    });

    expect(vendors).toEqual(["zod"]);
    expect(native).toEqual(convertSchema(Issue, { direction: "input" }));
  });

  it("reports a conversion that throws, with its cause", () => {
    const conversion = convertSchema(z.date(), { direction: "output" });

    expect(conversion).toEqual({ error: "failed", cause: expect.any(Error) });
  });

  it("reports a converter that throws as a failed conversion", () => {
    const cause = new Error("no converter yet");

    const conversion = convertSchema(v.string(), {
      direction: "input",
      converters: {
        valibot: () => {
          throw cause;
        },
      },
    });

    expect(conversion).toEqual({ error: "failed", cause });
  });

  it("passes the library options of the schema vendor only", () => {
    const libraryOptions = { valibot: { errorMode: "ignore" }, zod: { unrepresentable: "throw" } };

    const valibot = convertSchema(v.date(), {
      direction: "input",
      converters: { valibot: toValibotJsonSchema },
      libraryOptions,
    });
    const zod = convertSchema(z.date(), {
      direction: "input",
      libraryOptions: { valibot: libraryOptions.valibot },
    });

    expect(valibot).toEqual({ schema: {} });
    expect(zod).toMatchObject({ error: "failed" });
  });
});

describe("withoutDefaultDialect", () => {
  it("drops the $schema of the 2020-12 dialect only", () => {
    const dialect = "https://json-schema.org/draft/2020-12/schema";
    const draft07 = "http://json-schema.org/draft-07/schema#";

    expect(withoutDefaultDialect({ $schema: dialect, type: "string" })).toEqual({ type: "string" });
    expect(withoutDefaultDialect({ $schema: draft07, type: "string" })).toEqual({
      $schema: draft07,
      type: "string",
    });
    expect(withoutDefaultDialect({ type: "string" })).toEqual({ type: "string" });
  });
});
