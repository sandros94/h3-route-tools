import { describe, expectTypeOf, it } from "vitest";

import type { ClientInput } from "../src/wire.ts";

describe("ClientInput", () => {
  it("is unknown for an unknown input on every channel", () => {
    expectTypeOf<ClientInput<unknown, "json">>().toBeUnknown();
    expectTypeOf<ClientInput<unknown, "query">>().toBeUnknown();
    expectTypeOf<ClientInput<unknown, "headers">>().toBeUnknown();
  });

  describe("json", () => {
    it("keeps types, accepts toJSON() values where their result fits", () => {
      type Input = ClientInput<{ a: string; e: "x" | "y"; n?: number }, "json">;

      expectTypeOf({ a: "s", e: "x" as const }).toExtend<Input>();
      expectTypeOf({ a: new Date(), e: "y" as const, n: 1 }).toExtend<Input>();
      expectTypeOf({ a: new URL("https://h3.dev"), e: "x" as const }).toExtend<Input>();
      expectTypeOf({ a: "s", e: { toJSON: () => "x" as const } }).toExtend<Input>();
      expectTypeOf({ a: 1, e: "x" as const }).not.toExtend<Input>();
      expectTypeOf({ a: "s", e: new Date() }).not.toExtend<Input>();
      expectTypeOf({ a: "s", e: "x" as const, n: "1" }).not.toExtend<Input>();
    });

    it("makes inputs JSON.parse never yields unreachable", () => {
      expectTypeOf<ClientInput<{ at: Date }, "json">>().toEqualTypeOf<
        { at: never } | { toJSON(key: string): { at: never } }
      >();
      expectTypeOf({ at: new Date() }).not.toExtend<ClientInput<{ at: Date }, "json">>();
    });

    it("sends undefined array elements as null", () => {
      type Input = ClientInput<{ items: (string | null)[] }, "json">;

      expectTypeOf({ items: [undefined, "a"] }).toExtend<Input>();
      expectTypeOf({ items: [undefined] }).not.toExtend<ClientInput<{ items: string[] }, "json">>();
    });
  });

  describe("query", () => {
    it("stringifies numbers and booleans, needs two or more values for an array", () => {
      type Input = ClientInput<{ s: string; f: "true" | "false"; tags: string[] }, "query">;

      expectTypeOf({ s: 10, f: true, tags: ["a", "b"] as const }).toExtend<Input>();
      expectTypeOf({ s: "a", f: "false" as const, tags: ["a"] as const }).not.toExtend<Input>();
      expectTypeOf({ s: "a", f: "false" as const, tags: [] as string[] }).not.toExtend<Input>();
      expectTypeOf<ClientInput<{ n: number }, "query">>().toEqualTypeOf<{ n: never }>();
    });

    it("takes an array of any length for an optional scalar-or-array input", () => {
      type Input = ClientInput<{ tag?: string | string[] }, "query">;

      expectTypeOf({ tag: [] as string[] }).toExtend<Input>();
      expectTypeOf({ tag: "a" }).toExtend<Input>();
      expectTypeOf({}).toExtend<Input>();
    });
  });

  describe("form-data", () => {
    it("lets a Blob reach a File input, repeated entries reach an array", () => {
      type Input = ClientInput<{ file: File; ids: string[]; n?: string }, "form-data">;

      expectTypeOf({ file: new Blob(["x"]), ids: ["1", 2] as const }).toExtend<Input>();
      expectTypeOf({ file: "x", ids: ["1", "2"] as const }).not.toExtend<Input>();
    });
  });

  describe("urlencoded", () => {
    it("takes one stringified value per key, never an array", () => {
      type Input = ClientInput<{ q: string; tags: string[] }, "urlencoded">;

      expectTypeOf<Input>().toEqualTypeOf<{
        q: ClientInput<{ q: string }, "urlencoded">["q"];
        tags: never;
      }>();
      expectTypeOf({ q: 1 }).toExtend<Pick<Input, "q">>();
    });
  });

  describe("headers", () => {
    it("lets only lowercase names reach the schema", () => {
      type Input = ClientInput<{ "x-tenant": string; "X-Upper": string }, "headers">;

      expectTypeOf<Input["X-Upper"]>().toBeNever();
      expectTypeOf({ "x-tenant": 1 }).toExtend<Pick<Input, "x-tenant">>();
    });
  });

  describe("path", () => {
    it("stringifies each param into one segment", () => {
      type Input = ClientInput<{ id: string; slug: "a" | "b" }, "path">;

      expectTypeOf({ id: 42, slug: "a" as const }).toExtend<Input>();
      expectTypeOf({ id: "42", slug: "c" as const }).not.toExtend<Input>();
      expectTypeOf<ClientInput<{ id: string[] }, "path">>().toEqualTypeOf<{ id: never }>();
    });

    it("refuses null, and undefined except for an optional param", () => {
      type Input = ClientInput<{ id: string; slug: string | undefined }, "path">;

      expectTypeOf({ id: "a", slug: undefined }).toExtend<Input>();
      expectTypeOf({ id: null, slug: "a" }).not.toExtend<Input>();
      expectTypeOf({ id: undefined, slug: "a" }).not.toExtend<Input>();
      expectTypeOf({ id: "a", slug: null }).not.toExtend<Input>();
    });
  });
});
