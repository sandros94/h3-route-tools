<script setup lang="ts">
const api = useRequestEndpointFetch();
const { data: composable } = await useEndpointFetch("/api/me");
const { data: request } = await useAsyncData("me:request", () => api("/api/me"));
const { data: global } = await useAsyncData("me:global", () => $endpointFetch("/api/me"));
</script>

<template>
  <main>
    <p id="composable-session">{{ composable?.session ?? "anonymous" }}</p>
    <p id="composable-network">{{ composable?.network }}</p>
    <p id="request-session">{{ request?.session ?? "anonymous" }}</p>
    <p id="request-network">{{ request?.network }}</p>
    <p id="global-session">{{ global?.session ?? "anonymous" }}</p>
    <p id="global-network">{{ global?.network }}</p>
  </main>
</template>
