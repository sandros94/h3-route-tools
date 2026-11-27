import type { StrictEndpointUseFetch } from "../../../src/nuxt/runtime/app/strict-endpoint-fetch.ts";

declare const useStrictEndpointFetch: StrictEndpointUseFetch;

export async function checkStrictComposable() {
  const number = ref(1);
  const { data: issue, error } = await useStrictEndpointFetch("/api/projects/:id/issues/:number", {
    routerParams: { id: "web", number },
    query: { expand: "comments" },
  });
  const author: string | undefined = issue.value?.comments[0]?.author;
  const data: unknown = error.value?.data;

  // @ts-expect-error a pattern path needs its params
  await useStrictEndpointFetch("/api/projects/:id/issues/:number");

  await useStrictEndpointFetch("/api/projects/:id/issues/:number", {
    // @ts-expect-error number is missing
    routerParams: { id: "web" },
  });

  await useStrictEndpointFetch("/api/projects/:id/issues/:number", {
    // @ts-expect-error slug is not a param of the route
    routerParams: { id: "web", number, slug: "x" },
  });

  const { data: patched } = await useStrictEndpointFetch("/api/projects/web/issues/1", {
    method: "PATCH",
    body: { status: "closed" },
  });
  const status: "open" | "in_progress" | "closed" | undefined = patched.value?.status;

  await useStrictEndpointFetch("/api/projects/web/issues/1", {
    method: "PATCH",
    // @ts-expect-error "done" is not a status
    body: { status: "done" },
  });

  // @ts-expect-error the search answers no QUERY
  await useStrictEndpointFetch("/api/search", { method: "QUERY", body: { q: "x" } });

  const { data: picked } = await useStrictEndpointFetch("/api/projects/web/issues/1", {
    pick: ["title"],
  });
  const title: string | undefined = picked.value?.title;
  // @ts-expect-error status was not picked
  picked.value?.status;

  // @ts-expect-error a plain handler answers no endpoint operation
  await useStrictEndpointFetch("/api/projects");

  return { author, data, status, title };
}
