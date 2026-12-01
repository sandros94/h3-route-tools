<script setup lang="ts">
const schemas = useEndpointSchemas("/api/protected");
</script>

<template>
  <p id="schemas">{{ Object.keys(schemas).length }}</p>
</template>
