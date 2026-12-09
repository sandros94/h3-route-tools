import type { StandardSchemaV1 } from "@standard-schema/spec";
import { H3Event } from "h3";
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
