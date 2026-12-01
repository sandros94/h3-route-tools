import type { StandardSchemaV1 } from "@standard-schema/spec";
import { expectTypeOf } from "vitest";

export function checkClientSchemas() {
  const { POST } = useEndpointSchemas("/api/orders");
  expectTypeOf<
    StandardSchemaV1.InferInput<(typeof POST.body)["application/json"]>
  >().toEqualTypeOf<{
    sku: string;
    quantity: number;
  }>();

  // the shared params under ALL and merged into each method, the method file's DELETE beside them
  const product = useEndpointSchemas("/api/catalog/:sku");
  expectTypeOf<keyof typeof product>().toEqualTypeOf<"ALL" | "GET" | "PUT" | "DELETE">();
  expectTypeOf<StandardSchemaV1.InferOutput<typeof product.ALL.params>>().toEqualTypeOf<{
    sku: string;
  }>();
  expectTypeOf<StandardSchemaV1.InferOutput<typeof product.PUT.params>>().toEqualTypeOf<{
    sku: string;
  }>();

  // every media type, the one whose schema imports a server util too
  const notes = useEndpointSchemas("/api/notes");
  expectTypeOf<keyof (typeof notes)["POST"]["body"]>().toEqualTypeOf<
    "application/json" | "application/x-stocked+json"
  >();

  // @ts-expect-error /api/orders has no client schemas for GET
  void useEndpointSchemas("/api/orders").GET;
  // @ts-expect-error no endpoint has client schemas for /api/nope
  void useEndpointSchemas("/api/nope");
}
