<script setup lang="ts">
const route = useRoute();
const sku = ref(String(route.query.sku ?? "mug"));

const requests = useState("product:requests", () => 0);

function countRequest() {
  if (import.meta.client) requests.value++;
}

const { data: product } = useEndpointFetch("/api/catalog/:sku", {
  routerParams: { sku },
  onRequest: countRequest,
});
const { data: twin } = useEndpointFetch("/api/catalog/:sku", {
  routerParams: () => ({ sku: sku.value }),
  onRequest: countRequest,
});

const nuxtApp = useNuxtApp();
const keys = computed(() =>
  Object.keys(nuxtApp.payload.data)
    .filter((key) => key.startsWith("$f"))
    .sort(),
);
</script>

<template>
  <main>
    <p id="product">{{ product?.sku }}</p>
    <p id="twin">{{ twin?.sku }}</p>
    <p id="keys">{{ keys.join(",") }}</p>
    <p id="requests">{{ requests }}</p>
    <button id="next" type="button" @click="sku = 'tee'">T-shirt</button>
  </main>
</template>
