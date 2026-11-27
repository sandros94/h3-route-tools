import type { Serialize } from "nuxt/app";
import type { RequestBodyOf, ResponseBodyOf } from "@nuxt/nitro-v3-server/request-types";

import type create from "../server/api/items.post";
import type item from "../server/api/items/[id]";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

// Nuxt types every route by its own extractors, the methods of a file without a method suffix
// sharing the response of the whole handler.
export async function checkStockFetch(body: RequestBodyOf<typeof create>) {
  const created = await $fetch("/api/items", { method: "POST", body });
  const createdIsStock: Same<typeof created, Serialize<ResponseBodyOf<typeof create>>> = true;

  const deleted = await $fetch("/api/items/1", { method: "DELETE" });
  const deletedIsStock: Same<typeof deleted, Serialize<ResponseBodyOf<typeof item>>> = true;

  return { createdIsStock, deletedIsStock };
}
