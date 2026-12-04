import type { StandardSchemaV1 } from "@standard-schema/spec";
import { H3Event, HTTPError, assertBodySize } from "h3";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { BodyKind } from "../../src/_internal/media-type.ts";
import { gateRequest, readBodyOutput } from "../../src/_internal/request.ts";

describe("gateRequest", () => {
  it("binds the request's other methods to the request, once per method", () => {
    const request = Object.assign(new Request("http://localhost/"), {
      self(this: unknown) {
        return this;
      },
    });
    const event = createGatedEvent(request, { schema: z.unknown(), kind: "json" });

    const proxied = event.req as typeof request;

    expect(proxied).not.toBe(request);
    expect(proxied.self()).toBe(request);
    expect(proxied.self).toBe(proxied.self);
  });

  it("writes properties through to the request", () => {
    const request = new Request("http://localhost/");
    const event = createGatedEvent(request, { schema: z.unknown(), kind: "json" });

    (event.req as Request & { traced?: boolean }).traced = true;

    expect((request as Request & { traced?: boolean }).traced).toBe(true);
  });

  it("answers a body sent without Content-Type with a 415, validates an empty one", async () => {
    const send = (body: Blob) =>
      createGatedEvent(new Request("http://localhost/", { method: "POST", body }), {
        schema: z.undefined(),
        kind: undefined,
      });

    const unannounced = send(new Blob(["x"]));
    const empty = send(new Blob([]));

    await expect(readBodyOutput(unannounced.req)).rejects.toMatchObject({
      status: 415,
      message: "Missing Content-Type. Expected one of: application/json",
    });
    await expect(readBodyOutput(empty.req)).resolves.toBeUndefined();
  });

  it("collects a field repeated three times into one list", async () => {
    const event = createGatedEvent(createPost("a=1&a=2&a=3", "application/x-www-form-urlencoded"), {
      schema: z.object({ a: z.array(z.string()) }),
      kind: "urlencoded",
    });

    await expect(readBodyOutput(event.req)).resolves.toEqual({ a: ["1", "2", "3"] });
  });

  it("reads an empty JSON body as undefined", async () => {
    const event = createGatedEvent(createPost("", "application/json"), {
      schema: z.undefined(),
      kind: "json",
    });

    await expect(readBodyOutput(event.req)).resolves.toBeUndefined();
  });

  it("leaves the undefined fields of a form body OUTPUT out of its form data", async () => {
    const event = createGatedEvent(createPost("a=1", "application/x-www-form-urlencoded"), {
      schema: z.object({ a: z.string() }).transform(({ a }) => ({ a, b: undefined })),
      kind: "urlencoded",
    });

    const form = await event.req.formData();

    expect([...form]).toEqual([["a", "1"]]);
  });

  it("rejects a body of another kind read as form data with a 400", async () => {
    const event = createGatedEvent(createPost('{"n":1}', "application/json"), {
      schema: z.object({ n: z.number() }),
      kind: "json",
    });

    await expect(event.req.formData()).rejects.toMatchObject({
      status: 400,
      message: "Invalid form data body",
    });
  });

  it("refuses a form body OUTPUT that is no plain object", async () => {
    const event = createGatedEvent(createPost("a=1", "application/x-www-form-urlencoded"), {
      schema: z.object({ a: z.string() }).transform(({ a }) => [a]),
      kind: "urlencoded",
    });

    await expect(event.req.formData()).rejects.toThrow(
      "req.formData(): the body OUTPUT is not form fields (strings, files or lists of them): read it with getEndpointInput(event).body()",
    );
  });

  it("keeps the HTTP error of a size-limited request h3 assigns later", async () => {
    const event = createGatedEvent(createPost("a=1&b=2", "application/x-www-form-urlencoded"), {
      schema: z.object({ a: z.string() }),
      kind: "form-data",
    });

    assertBodySize(event, 2);

    const rejection = await event.req.formData().catch((error: unknown) => error);

    expect(HTTPError.isError(rejection)).toBe(true);
    expect(rejection).toMatchObject({ status: 413 });
  });
});

describe("readBodyOutput", () => {
  it("rejects a request that validates no body", async () => {
    await expect(readBodyOutput(new Request("http://localhost/"))).rejects.toThrow(
      new TypeError("The request validates no body"),
    );
  });
});

function createGatedEvent(
  request: Request,
  { schema, kind }: { schema: StandardSchemaV1; kind: BodyKind | undefined },
): H3Event {
  const event = new H3Event(request);
  gateRequest(event, { schema, kind, declared: ["application/json"], onError: undefined });

  return event;
}

function createPost(body: string, contentType: string): Request {
  return new Request("http://localhost/", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });
}
