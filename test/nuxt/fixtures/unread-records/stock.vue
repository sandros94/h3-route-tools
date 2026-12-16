<script setup lang="ts">
const schemas = getEndpointSchemas("/api/unread/stock");
</script>

<template>
  <p id="schemas">{{ Object.keys(schemas).length }}</p>
</template>
