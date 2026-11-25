<script setup lang="ts">
const api = useEndpointFetch();
const { data: me } = await useAsyncData("me", () => api("/api/me"));
</script>

<template>
  <main>
    <p id="session">{{ me?.session ?? "anonymous" }}</p>
    <p id="network">{{ me?.network }}</p>
  </main>
</template>
