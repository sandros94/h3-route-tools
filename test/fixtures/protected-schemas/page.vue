<script setup lang="ts">
const schemas = getEndpointSchemas("/api/protected");
</script>

<template>
  <p id="schemas">{{ Object.keys(schemas).length }}</p>
</template>
