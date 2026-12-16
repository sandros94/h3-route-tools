<script setup lang="ts">
const { GET } = getEndpointSchemas("/api/catalog/mug");
</script>

<template>
  <p id="params">{{ Object.keys(GET).join(",") }}</p>
</template>
