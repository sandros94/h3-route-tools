<script setup lang="ts">
const { data: server } = await useAsyncData("go:server", () => probeRedirects("ssr"));

const { data: html, error: htmlError } = await useFetch("/api/go", { query: { kind: "html" } });
const { data: bare, error: bareError } = await useFetch("/api/go", { query: { kind: "bare" } });
const { data: lazy, error: lazyError } = useFetch("/api/go", {
  query: { kind: "html" },
  server: false,
  key: "go:client-usefetch",
});

const client = ref<Record<string, string>>({});
onMounted(async () => {
  client.value = await probeRedirects("client");
});

const rows = computed(() => ({
  ...server.value,
  "ssr-usefetch-html": `${toLabel(html.value)}|${toLabel(htmlError.value?.statusCode)}`,
  "ssr-usefetch-bare": `${toLabel(bare.value)}|${toLabel(bareError.value?.statusCode)}`,
  "client-usefetch-html": `${toLabel(lazy.value)}|${toLabel(lazyError.value?.statusCode)}`,
  ...client.value,
}));

async function probeRedirects(prefix: string): Promise<Record<string, string>> {
  const raw = await $fetch.raw("/api/go", { query: { kind: "html" } });
  const manual = await $fetch.raw("/api/go", { query: { kind: "html" }, redirect: "manual" });

  return {
    [`${prefix}-html`]: await settle(() => $fetch("/api/go", { query: { kind: "html" } })),
    [`${prefix}-bare`]: await settle(() => $fetch("/api/go", { query: { kind: "bare" } })),
    [`${prefix}-hop`]: await settle(() => $fetch("/api/hop")),
    [`${prefix}-raw-status`]: `${raw.status}:${raw.type}:${raw.redirected}:${toLabel(raw._data)}`,
    [`${prefix}-manual`]: `${manual.status}:${manual.type}:${manual.redirected}:${toLabel(manual._data)}`,
    [`${prefix}-fail`]: await settle(() => $fetch("/api/go", { query: { kind: "fail" } })),
    [`${prefix}-stay`]: await settle(async () => {
      const stayed = await $fetch.raw("/api/go", { query: { kind: "stay" } });

      return `${stayed.status}:${stayed.redirected}:${toLabel(stayed._data)}`;
    }),
    [`${prefix}-error`]: await settle(() =>
      $fetch("/api/go", { query: { kind: "html" }, redirect: "error" }),
    ),
  };
}

async function settle(run: () => Promise<unknown>): Promise<string> {
  try {
    return toLabel(await run());
  } catch (error) {
    const fetchError = error as {
      statusCode?: number;
      data?: unknown;
      name?: string;
      response?: Response;
    };
    const data = toLabel(fetchError.data).slice(0, 40);

    return `thrown:${fetchError.name}:${fetchError.statusCode}:${fetchError.response?.redirected}:${data}`;
  }
}

function toLabel(value: unknown): string {
  if (value === undefined) return "undefined";
  if (typeof value === "string") return value.startsWith("<html") ? "html-note" : `string:${value}`;

  return JSON.stringify(value);
}
</script>

<template>
  <main>
    <p v-for="(value, id) in rows" :id="id" :key="id">{{ value }}</p>
  </main>
</template>
