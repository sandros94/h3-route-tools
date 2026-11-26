import type { FetchdtsRoutes } from "route-tools-nuxt/types";

const useApi = createUseFetch({ routes: {} as FetchdtsRoutes });

export async function checkCreateUseFetch() {
  const { data: issue } = await useApi("/api/projects/web/issues/1", {
    query: { expand: "comments" },
  });
  const author: string | undefined = issue.value?.comments[0]?.author;

  const { data: patched } = await useApi("/api/projects/web/issues/1", {
    method: "PATCH",
    body: { status: "closed" },
  });
  const status: "open" | "in_progress" | "closed" | undefined = patched.value?.status;

  const { data: hits } = await useApi("/api/search", { query: { q: "web", limit: 5 } });
  const name: string | undefined = hits.value?.[0]?.name;

  await useApi("/api/projects/web/issues/1", {
    method: "PATCH",
    // @ts-expect-error "done" is not a status
    body: { status: "done" },
  });

  // @ts-expect-error a plain handler answers no endpoint operation
  await useApi("/api/projects");

  // @ts-expect-error no DELETE route matches /api/projects/web/issues/1
  await useApi("/api/projects/web/issues/1", { method: "DELETE" });

  return { author, status, name };
}
