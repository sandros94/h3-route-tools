<script setup lang="ts">
const { data: products } = await useEndpointFetch("/api/catalog");
</script>

<template>
  <main>
    <h1>Catalog</h1>
    <ul>
      <li v-for="product in products" :key="product.sku">
        {{ product.name }} · {{ product.price }}
      </li>
    </ul>
  </main>
</template>
