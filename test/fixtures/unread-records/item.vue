<script setup lang="ts">
const schemas = useEndpointSchemas("/api/unread/item");
</script>

<template>
  <p id="schemas">{{ Object.keys(schemas).length }}</p>
</template>
