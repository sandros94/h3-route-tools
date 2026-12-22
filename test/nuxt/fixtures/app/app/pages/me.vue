<script setup lang="ts">
import { $endpointFetch, useEndpointFetch, useRequestEndpointFetch } from "#imports";

const { data: composable } = useEndpointFetch("/api/me");

const requestFetch = useRequestEndpointFetch();
const { data: request } = useAsyncData("me:request", () => requestFetch("/api/me"));

const { data: global } = useAsyncData("me:global", () => $endpointFetch("/api/me"));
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
