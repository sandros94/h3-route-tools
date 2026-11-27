<script setup lang="ts">
const route = useRoute();
const number = ref(String(route.query.value ?? "1"));
const requests = useState("endpoint-fetch:requests", () => 0);
const count = () => {
  if (import.meta.client) requests.value++;
};

const { data: issue } = await useEndpointFetch("/api/projects/:id/issues/:number", {
  routerParams: { id: "web", number },
  onRequest: count,
});
const { data: twin } = await useEndpointFetch("/api/projects/:id/issues/:number", {
  routerParams: () => ({ id: "web", number: number.value }),
  onRequest: count,
});

const nuxtApp = useNuxtApp();
const keys = computed(() =>
  Object.keys(nuxtApp.payload.data)
    .filter((key) => key.startsWith("$f"))
    .sort(),
);
const hydrated = ref(false);
onMounted(() => {
  hydrated.value = true;
  const next = route.query.next;
  if (typeof next === "string") setTimeout(() => (number.value = next), 50);
});
</script>

<template>
  <main>
    <p id="value">{{ issue?.number }}</p>
    <p id="twin">{{ twin?.number }}</p>
    <p id="keys">{{ keys.join(",") }}</p>
    <p id="requests">{{ requests }}</p>
    <p id="hydrated">{{ hydrated }}</p>
  </main>
</template>
