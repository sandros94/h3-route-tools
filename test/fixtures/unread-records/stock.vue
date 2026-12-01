<script setup lang="ts">
const schemas = useEndpointSchemas("/api/unread/stock");
</script>

<template>
  <p id="schemas">{{ Object.keys(schemas).length }}</p>
</template>
