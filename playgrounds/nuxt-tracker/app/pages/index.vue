<script setup lang="ts">
const { data: projects, error: projectsError } = await useEndpointFetch("/api/projects");

if (projectsError.value) {
  throw createError({
    status: projectsError.value.status,
    statusText: projectsError.value.statusText,
    fatal: true,
  });
}

const error = ref<string>();

async function addProject(event: SubmitEvent) {
  const form = event.currentTarget;
  if (!(form instanceof HTMLFormElement)) return;

  const fields = new FormData(form);
  const response = await $endpointFetch.raw("/api/projects", {
    method: "POST",
    body: {
      key: String(fields.get("key")),
      name: String(fields.get("name")),
      description: String(fields.get("description")),
    },
    ignoreResponseError: true,
  });

  if (response.status !== 201) {
    error.value = response._data?.message;
    return;
  }

  await navigateTo(`/projects/${response._data!.key}`);
}
</script>

<template>
  <main>
    <h1>Projects</h1>
    <ul>
      <li v-for="project in projects" :key="project.key">
        <NuxtLink :to="`/projects/${project.key}`">{{ project.key }} · {{ project.name }}</NuxtLink>
        ({{ project.openIssues }} open, owned by {{ project.owner }})
      </li>
    </ul>
    <p v-if="projects?.length === 0">No projects yet.</p>

    <h2>New project</h2>
    <form @submit.prevent="addProject">
      <input name="key" placeholder="Key, such as WEB" :pattern="PROJECT_KEY.source" required />
      <input name="name" placeholder="Name" required />
      <textarea name="description" placeholder="Description" />
      <button type="submit">Create</button>
      <p v-if="error" class="error">{{ error }}</p>
    </form>
  </main>
</template>
