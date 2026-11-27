import { createEndpointFetch } from "h3-route-tools/fetch";
import type { TypedFetchRequestBody, TypedFetchResponseBody } from "fetchdts";
import type { FetchdtsRoutes } from "h3-route-tools/nitro";

const $fetch = createEndpointFetch({ baseURL: "https://edge.example.com" });

export async function checkRoutes() {
  const hello = await $fetch("/hello", { query: { name: "workerd" } });
  const item = await $fetch("/items/:id", { routerParams: { id: "1" } });
  const saved = await $fetch("/items/2", { method: "PUT", body: { name: "second" } });

  // @ts-expect-error `/items/:id` answers GET and PUT only
  await $fetch("/items/1", { method: "DELETE" });
  // @ts-expect-error a name is a string
  await $fetch("/items/1", { method: "PUT", body: { name: 1 } });
  // @ts-expect-error no route matches
  await $fetch("/nope");

  return { message: hello.message, name: item.name, id: saved.id };
}

export const hello: TypedFetchResponseBody<FetchdtsRoutes, "/hello", "GET"> = {
  message: "hi",
  runtime: "workerd",
};
export const rename: TypedFetchRequestBody<FetchdtsRoutes, "/items/1", "PUT"> = { name: "first" };
// @ts-expect-error a PUT body needs a name
export const nameless: TypedFetchRequestBody<FetchdtsRoutes, "/items/1", "PUT"> = {};
type Item = TypedFetchResponseBody<FetchdtsRoutes, "/items/1", "GET">;
// @ts-expect-error `/items/1` responds with a string id
export const numeric: Item = { id: 1, name: "" };
