import { registerSchema, validate } from "@hyperjump/json-schema/draft-2020-12";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { defineEndpoint } from "../../../src/core/index.ts";
import type { AnyEndpoint } from "../../../src/core/index.ts";
import { ERROR_SCHEMAS } from "../../../src/core/openapi/error-schemas.ts";
import type { ErrorSchemaName } from "../../../src/core/openapi/error-schemas.ts";

const DIALECT = "https://json-schema.org/draft/2020-12/schema";

for (const [name, schema] of Object.entries<object>(ERROR_SCHEMAS)) {
  const dialected = { $schema: DIALECT, ...structuredClone(schema) };
  registerSchema(dialected as Parameters<typeof registerSchema>[0], toSchemaURI(name));
}

describe("ERROR_SCHEMAS", () => {
  const endpoint = defineEndpoint({
    method: "POST",
    validate: { body: z.object({ tags: z.array(z.object({ name: z.string() })) }) },

    handler: async (event) => {
      const { tags } = await event.validated.body();
      if (tags.length === 0) throw new Error("no tags");
      return tags;
    },
  });
  const keyed = defineEndpoint({
    method: "POST",
    validate: { body: v.object({ tags: v.array(v.object({ name: v.string() })) }) },

    handler: async (event) => (await event.validated.body()).tags,
  });

  it("describes the error bodies h3 answers", async () => {
    const invalid = await readError(endpoint, JSON.stringify({ tags: [{ name: 1 }] }));
    const invalidKeyed = await readError(keyed, JSON.stringify({ tags: [{ name: 1 }] }));
    const unreadable = await readError(endpoint, "{");
    const unsupported = await readError(endpoint, "tags", "text/plain");
    const unhandled = await readError(endpoint, JSON.stringify({ tags: [] }));

    expect(invalid).toMatchObject({
      status: 400,
      data: { issues: [{ path: ["tags", 0, "name"] }] },
    });
    expect(await isValid("ValidationError", invalid)).toBe(true);
    expect(invalidKeyed).toMatchObject({
      status: 400,
      data: { issues: [{ path: [{ key: "tags" }, { key: 0 }, { key: "name" }] }] },
    });
    expect(await isValid("ValidationError", invalidKeyed)).toBe(true);
    expect(unreadable).toMatchObject({ status: 400 });
    expect(await isValid("ValidationError", unreadable)).toBe(true);
    expect(unsupported).toMatchObject({ status: 415 });
    expect(await isValid("HTTPError", unsupported)).toBe(true);
    expect(unhandled).toEqual({ status: 500, unhandled: true, message: "HTTPError" });
    expect(await isValid("InternalServerError", unhandled)).toBe(true);
  });
});

function toSchemaURI(name: string): string {
  return `https://h3-route-tools.test/error-schemas/${name}`;
}

async function isValid(name: ErrorSchemaName, body: unknown): Promise<boolean> {
  const validator = await validate(toSchemaURI(name));
  return validator(body as Parameters<typeof validator>[0]).valid;
}

async function readError(
  endpoint: AnyEndpoint,
  body: string,
  contentType = "application/json",
): Promise<unknown> {
  const request = new Request("http://localhost/", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });
  return (await endpoint.fetch(request)).json();
}
