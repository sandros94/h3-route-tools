<script setup lang="ts">
const { data: projects } = await useFetch("/api/projects");
</script>

<template>
  <main>
    <h1>Projects</h1>
    <ul>
      <li v-for="project in projects" :key="project.id">
        <NuxtLink :to="`/projects/${project.id}`">{{ project.key }} · {{ project.name }}</NuxtLink>
      </li>
    </ul>
  </main>
</template>
