<script setup lang="ts">
const schemas = useEndpointSchemas("/api/unread/admin/users");
</script>

<template>
  <p id="schemas">{{ Object.keys(schemas).length }}</p>
</template>
