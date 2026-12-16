import type { StandardSchemaV1 } from "@standard-schema/spec";
import { expectTypeOf } from "vitest";

export function checkClientSchemas() {
  const { POST } = getEndpointSchemas("/api/orders");

  expectTypeOf<
    StandardSchemaV1.InferInput<(typeof POST.body)["application/json"]>
  >().toEqualTypeOf<{
    sku: string;
    quantity: number;
  }>();

  // the shared params under ALL and merged into each method, the method file's DELETE beside them
  const product = getEndpointSchemas("/api/catalog/:sku");

  expectTypeOf<keyof typeof product>().toEqualTypeOf<"ALL" | "GET" | "PUT" | "DELETE">();
  expectTypeOf<StandardSchemaV1.InferOutput<typeof product.ALL.params>>().toEqualTypeOf<{
    sku: string;
  }>();
  expectTypeOf<StandardSchemaV1.InferOutput<typeof product.PUT.params>>().toEqualTypeOf<{
    sku: string;
  }>();

  // every media type, including the schema imported from the catalog layer
  const notes = getEndpointSchemas("/api/notes");

  expectTypeOf<keyof (typeof notes)["POST"]["body"]>().toEqualTypeOf<
    "application/json" | "application/x-stocked+json"
  >();

  // the body shortcuts: the very schemas of body, none for a body the endpoint answers with 415
  expectTypeOf(POST.json).toEqualTypeOf<(typeof POST.body)["application/json"]>();
  // @ts-expect-error /api/orders answers a FormData body with 415
  void POST.formData;
  // @ts-expect-error /api/orders answers a string body with 415
  void POST.text;
  expectTypeOf(notes.POST.json).toEqualTypeOf<(typeof notes.POST.body)["application/json"]>();

  // @ts-expect-error /api/orders has no client schemas for GET
  void getEndpointSchemas("/api/orders").GET;
  // @ts-expect-error no endpoint has client schemas for /api/nope
  void getEndpointSchemas("/api/nope");
}
