import { toStandardJsonSchema } from "@valibot/to-json-schema";
import { type } from "arktype";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { convertSchema, hasJSONSchema } from "../../src/openapi/json-schema.ts";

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
    const valibot = (s: unknown) => toStandardJsonSchema(s as v.GenericSchema);
    expect(convertSchema(schema, { direction: "input" })).toEqual({ error: "unsupported" });
    expect(convertSchema(schema, { direction: "input", converters: { zod: valibot } })).toEqual({
      error: "unsupported",
    });
    expect(convertSchema(schema, { direction: "input", converters: { valibot } })).toEqual({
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
    const native = convertSchema(Issue, {
      direction: "input",
      converters: { zod: () => undefined },
    });
    expect(native).toEqual(convertSchema(Issue, { direction: "input" }));
  });

  it("reports a conversion that throws, with its cause", () => {
    const result = convertSchema(z.date(), { direction: "output" });
    expect(result).toEqual({ error: "failed", cause: expect.any(Error) });
  });

  it("reports a converter that throws as a failed conversion", () => {
    const cause = new Error("no converter yet");
    const result = convertSchema(v.string(), {
      direction: "input",
      converters: {
        valibot: () => {
          throw cause;
        },
      },
    });
    expect(result).toEqual({ error: "failed", cause });
  });

  it("passes the library options of the schema vendor only", () => {
    const valibot = (s: unknown) => toStandardJsonSchema(s as v.GenericSchema);
    expect(
      convertSchema(v.date(), {
        direction: "input",
        converters: { valibot },
        libraryOptions: { valibot: { errorMode: "ignore" }, zod: { unrepresentable: "throw" } },
      }),
    ).toEqual({ schema: {} });
    expect(
      convertSchema(z.date(), {
        direction: "input",
        libraryOptions: { valibot: { errorMode: "ignore" } },
      }),
    ).toMatchObject({ error: "failed" });
  });
});
