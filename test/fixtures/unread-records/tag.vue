<script setup lang="ts">
const schemas = useEndpointSchemas("/api/unread/tag");
</script>

<template>
  <p id="schemas">{{ Object.keys(schemas).length }}</p>
</template>
