<script setup lang="ts">
const schemas = getEndpointSchemas("/api/unread/tag");
</script>

<template>
  <p id="schemas">{{ Object.keys(schemas).length }}</p>
</template>
