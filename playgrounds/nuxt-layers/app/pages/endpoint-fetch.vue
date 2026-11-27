<script setup lang="ts">
const route = useRoute();
const sku = ref(String(route.query.value ?? "mug"));
const requests = useState("endpoint-fetch:requests", () => 0);
const count = () => {
  if (import.meta.client) requests.value++;
};

const { data: product } = await useEndpointFetch("/api/catalog/:sku", {
  routerParams: { sku },
  onRequest: count,
});
const { data: twin } = await useEndpointFetch("/api/catalog/:sku", {
  routerParams: () => ({ sku: sku.value }),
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
  if (typeof next === "string") setTimeout(() => (sku.value = next), 50);
});
</script>

<template>
  <main>
    <p id="value">{{ product?.sku }}</p>
    <p id="twin">{{ twin?.sku }}</p>
    <p id="keys">{{ keys.join(",") }}</p>
    <p id="requests">{{ requests }}</p>
    <p id="hydrated">{{ hydrated }}</p>
  </main>
</template>
