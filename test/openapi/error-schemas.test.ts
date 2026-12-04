import { registerSchema, validate } from "@hyperjump/json-schema/draft-2020-12";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { defineEndpoint } from "../../src/index.ts";
import type { AnyEndpoint } from "../../src/index.ts";
import { ERROR_SCHEMAS } from "../../src/openapi/error-schemas.ts";
import type { ErrorSchemaName } from "../../src/openapi/error-schemas.ts";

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
      const { tags } = await event.req.json();
      if (tags.length === 0) throw new Error("no tags");

      return tags;
    },
  });

  it("describes the error bodies h3 answers", async () => {
    const invalid = await readError(endpoint, JSON.stringify({ tags: [{ name: 1 }] }));
    const unreadable = await readError(endpoint, "{");
    const unsupported = await readError(endpoint, "tags", "text/plain");
    const unhandled = await readError(endpoint, JSON.stringify({ tags: [] }));

    expect(invalid).toMatchObject({
      status: 400,
      data: { issues: [{ path: ["tags", 0, "name"] }] },
    });
    expect(await isValid("ValidationError", invalid)).toBe(true);
    expect(unreadable).toMatchObject({ status: 400 });
    expect(await isValid("ValidationError", unreadable)).toBe(true);
    expect(unsupported).toMatchObject({ status: 415 });
    expect(await isValid("HTTPError", unsupported)).toBe(true);
    expect(unhandled).toEqual({ status: 500, unhandled: true, message: "HTTPError" });
    expect(await isValid("InternalServerError", unhandled)).toBe(true);
  });

  it("accepts issue paths of keys and key objects only, as Standard Schema reports them", async () => {
    const toBody = (path: unknown[]) => ({
      status: 400,
      message: "Validation failed",
      data: { message: "Validation failed", issues: [{ message: "Invalid", path }] },
    });

    expect(await isValid("ValidationError", toBody(["a", 0, { key: "b" }, { key: 1 }]))).toBe(true);
    expect(await isValid("ValidationError", toBody([true]))).toBe(false);
    expect(await isValid("ValidationError", toBody([{}]))).toBe(false);
    expect(await isValid("ValidationError", toBody([{ key: true }]))).toBe(false);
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
