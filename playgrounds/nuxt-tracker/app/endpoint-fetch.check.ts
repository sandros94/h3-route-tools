export async function checkComposable() {
  const number = ref(1);
  const { data: issue } = await useEndpointFetch("/api/projects/:id/issues/:number", {
    routerParams: { id: "web", number },
    query: { expand: "comments" },
  });
  const author: string | undefined = issue.value?.comments[0]?.author;

  const { data: getter } = await useEndpointFetch("/api/projects/:id/issues/:number", {
    routerParams: () => ({ id: "web", number: number.value }),
  });
  const status: "open" | "in_progress" | "closed" | undefined = getter.value?.status;

  await useEndpointFetch("/api/projects/:id/issues/:number", {
    routerParams: { id: "web", number },
    // @ts-expect-error "everything" is not an expansion
    query: { expand: "everything" },
  });

  const { data: patched } = await useEndpointFetch("/api/projects/:id/issues/:number", {
    method: "PATCH",
    routerParams: { id: "web", number: 1 },
    body: { status: "closed" },
  });
  const title: string | undefined = patched.value?.title;

  await useEndpointFetch("/api/projects/:id/issues/:number", {
    method: "PATCH",
    routerParams: { id: "web", number: 1 },
    // @ts-expect-error "done" is not a status
    body: { status: "done" },
  });

  // @ts-expect-error the issue route answers no DELETE
  await useEndpointFetch("/api/projects/:id/issues/:number", { method: "DELETE" });

  // @ts-expect-error no route answers /api/nope
  await useEndpointFetch("/api/nope");

  const { data: hits } = await useEndpointFetch("/api/search", { query: { q: "web", limit: 5 } });
  const name: string | undefined = hits.value?.[0]?.name;

  return { author, status, title, name };
}

// Nuxt types the composable's options: routerParams are not tied to the path, QUERY is not a method
// and the error data is unknown.
export async function checkComposableLimits() {
  await useEndpointFetch("/api/projects/:id/issues/:number");
  await useEndpointFetch("/api/projects/:id/issues/:number", { routerParams: { slug: "web" } });

  // @ts-expect-error QUERY is not a method of Nuxt's typed fetch
  await useEndpointFetch("/api/search", { method: "QUERY", query: { q: "x" } });

  const { error } = await useEndpointFetch("/api/projects/:id/issues/:number", {
    routerParams: { id: "web", number: 1 },
  });
  const data: unknown = error.value?.data;
  return { data };
}

const tagged = defineUseFetchAddon<{ tag?: string }, { tag: string }>({
  key: (options) => options.tag ?? null,
  setup: (options) => () => ({ tag: options.tag ?? "none" }),
});

const useTaggedEndpointFetch = createUseFetch({ lazy: true, addons: [endpointClient, tagged] });

export async function checkComposedVariant() {
  const pending = useTaggedEndpointFetch("/api/projects/:id/issues/:number", {
    routerParams: { id: "web", number: 1 },
    tag: "issue",
  });
  const tag: string = pending.tag;
  const { data } = await pending;
  const status: "open" | "in_progress" | "closed" | undefined = data.value?.status;

  // @ts-expect-error the tag is a string
  await useTaggedEndpointFetch("/api/search", { query: { q: "x" }, tag: 1 });

  const { data: ids } = await useTaggedEndpointFetch("/api/search", {
    query: { q: "web" },
    transform: (hits) => hits.map((hit) => hit.id),
    default: () => [],
  });
  const first: string | undefined = ids.value[0];

  return { tag, status, first };
}
