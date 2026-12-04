import type {
  ErrorWire,
  InvalidBodyErrorWire,
  UnhandledErrorWire,
  ValidationErrorWire,
} from "h3-route-tools";
import { expectTypeOf } from "vitest";

import type { NuxtError, TypedServerError } from "#app";

type Product = { sku: string; name: string; price: number; stock: number };

export async function checkNuxtFetch() {
  expectTypeOf(await $fetch("/api/catalog/mug")).toEqualTypeOf<Product>();
  expectTypeOf(
    await $fetch("/api/catalog/mug", { method: "PUT", body: { price: 10, stock: 3 } }),
  ).toEqualTypeOf<Product>();
  expectTypeOf(await $fetch("/api/catalog/mug", { method: "DELETE" })).toEqualTypeOf<{
    removed: string;
  }>();

  await $fetch("/api/catalog/mug", {
    method: "PUT",
    // @ts-expect-error the stock is a number
    body: { price: 10, stock: "3" },
  });

  // @ts-expect-error the catalog item answers no PATCH
  await $fetch("/api/catalog/mug", { method: "PATCH" });

  expectTypeOf(
    await $fetch("/api/orders", { method: "POST", body: { sku: "mug", quantity: 2 } }),
  ).toEqualTypeOf<{ id: string; sku: string; quantity: number }>();

  expectTypeOf<TypedServerError<"/api/orders", "post">>().toEqualTypeOf<
    | { message: string }
    | ValidationErrorWire
    | InvalidBodyErrorWire
    | ErrorWire
    | UnhandledErrorWire
  >();
  // A methodless file, out of Nuxt's route list, typed by the module's augmentation alone
  expectTypeOf<TypedServerError<"/api/catalog/mug", "get">>().toEqualTypeOf<
    { message: string } | ValidationErrorWire | UnhandledErrorWire
  >();

  // Nuxt types useFetch's error as NuxtError<unknown> in every overload, never by TypedServerError
  const { error } = await useFetch("/api/orders", {
    method: "POST",
    body: { sku: "mug", quantity: 2 },
  });

  expectTypeOf(error.value).toEqualTypeOf<NuxtError<unknown> | undefined>();

  await $fetch("/api/orders", {
    method: "POST",
    // @ts-expect-error the quantity is a number
    body: { sku: "mug", quantity: "2" },
  });

  expectTypeOf(await $fetch("/api/search", { query: { q: "mug", limit: 5 } })).toEqualTypeOf<
    { sku: string; score: number }[]
  >();

  // @ts-expect-error q is required
  await $fetch("/api/search", { query: { limit: 5 } });

  expectTypeOf(await $fetch("/api/catalog/mug/reviews")).toEqualTypeOf<
    { sku: string; rating: number; text: string }[]
  >();

  await $fetch("/api/catalog/mug/reviews", {
    method: "POST",
    // @ts-expect-error a rating is a number
    body: { rating: "4", text: "Soft" },
  });

  // @ts-expect-error the reviews endpoint answers no DELETE
  await $fetch("/api/catalog/mug/reviews", { method: "DELETE" });

  expectTypeOf(await $fetch("/api/health", { method: "DELETE" })).toEqualTypeOf<{
    ok: boolean;
    checkedAt: string;
  }>();

  // @ts-expect-error no route answers /api/nope
  await $fetch("/api/nope");
}
