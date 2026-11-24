<script setup lang="ts">
import type { IssueStatus } from "tracker-store";

const route = useRoute("projects-id");
const status = ref<IssueStatus | undefined>();

const { data: project } = await useFetch(`/api/projects/${route.params.id}`);
const { data: issues } = await useFetch(`/api/projects/${route.params.id}/issues`, {
  query: { status },
});
</script>

<template>
  <main v-if="project">
    <h1>{{ project.name }}</h1>
    <p>{{ project.description }}</p>
    <select v-model="status">
      <option :value="undefined">all</option>
      <option v-for="s in ISSUE_STATUSES" :key="s" :value="s">{{ s }}</option>
    </select>
    <ul>
      <li v-for="issue in issues" :key="issue.id">
        {{ project.key }}-{{ issue.number }} {{ issue.title }} ({{ issue.status }})
      </li>
    </ul>
  </main>
</template>
