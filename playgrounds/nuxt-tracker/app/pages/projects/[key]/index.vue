<script setup lang="ts">
import { z } from "zod";

const route = useRoute("projects-key");
const key = computed(() => route.params.key);
const { user } = useUserSession();

const { data: users } = useEndpointFetch("/api/users");

const filter = reactive({
  status: "open" as IssueStatus | "",
  priority: "" as IssuePriority | "",
  label: "",
  assignee: "",
  q: "",
});
const { data: issues, refresh } = useEndpointFetch("/api/projects/:key/issues", {
  routerParams: { key },
  query: computed(() => ({
    status: filter.status || undefined,
    priority: filter.priority || undefined,
    label: filter.label || undefined,
    assignee: filter.assignee || undefined,
    q: filter.q || undefined,
  })),
});

const { data: project, error: projectError } = await useEndpointFetch("/api/projects/:key", {
  routerParams: { key },
});

if (projectError.value) {
  throw createError({
    status: projectError.value.status,
    statusText: projectError.value.statusText,
    fatal: true,
  });
}

const error = ref<string>();

async function openIssue(event: SubmitEvent) {
  const form = event.currentTarget;
  if (!(form instanceof HTMLFormElement)) return;

  const fields = new FormData(form);
  const response = await $endpointFetch.raw("/api/projects/:key/issues", {
    method: "POST",
    routerParams: { key: key.value },
    body: {
      title: String(fields.get("title")),
      body: String(fields.get("body")),
      priority: z.enum(ISSUE_PRIORITIES).parse(fields.get("priority")),
      labels: splitLabels(String(fields.get("labels"))),
    },
    ignoreResponseError: true,
  });

  if (response.status !== 201) {
    error.value = response._data?.message;
    return;
  }

  form.reset();
  error.value = undefined;
  await refresh();
}

// The file is checked with the endpoint's own schema before uploading it
const importSchemas = getEndpointSchemas("/api/projects/:key/issues/import");
const importError = ref<string>();

async function importIssues(event: SubmitEvent) {
  const form = event.currentTarget;
  if (!(form instanceof HTMLFormElement)) return;

  const fields = new FormData(form);
  const validation = await importSchemas.POST.formData["~standard"].validate({
    file: fields.get("file"),
  });
  importError.value = validation.issues?.[0]?.message;
  if (validation.issues) return;

  const response = await $endpointFetch.raw("/api/projects/:key/issues/import", {
    method: "POST",
    routerParams: { key: key.value },
    body: fields,
    ignoreResponseError: true,
  });

  if (response.status !== 201) {
    importError.value = response._data?.message;
    return;
  }

  form.reset();
  await refresh();
}

const removeError = ref<string>();

async function removeProject() {
  if (!confirm(`Delete ${key.value} and all its issues?`)) return;

  const response = await $endpointFetch.raw("/api/projects/:key", {
    method: "DELETE",
    routerParams: { key: key.value },
    ignoreResponseError: true,
  });

  if (response.status !== 204) {
    removeError.value = response._data?.message;
    return;
  }

  await navigateTo("/");
}
</script>

<template>
  <main v-if="project">
    <h1>{{ project.key }} · {{ project.name }}</h1>
    <p>{{ project.description }}</p>
    <p>
      Owned by {{ project.owner }}
      <button v-if="project.owner === user?.username" type="button" @click="removeProject">
        Delete project
      </button>
    </p>
    <p v-if="removeError" class="error">{{ removeError }}</p>

    <h2>Issues</h2>
    <form @submit.prevent>
      <select v-model="filter.status">
        <option value="">any status</option>
        <option v-for="status in ISSUE_STATUSES" :key="status" :value="status">
          {{ status }}
        </option>
      </select>
      <select v-model="filter.priority">
        <option value="">any priority</option>
        <option v-for="priority in ISSUE_PRIORITIES" :key="priority" :value="priority">
          {{ priority }}
        </option>
      </select>
      <select v-model="filter.assignee">
        <option value="">anyone</option>
        <option v-for="member in users" :key="member.id" :value="member.username">
          {{ member.username }}
        </option>
      </select>
      <input v-model.lazy="filter.label" placeholder="Label" />
      <input v-model.lazy="filter.q" type="search" placeholder="Search" />
    </form>
    <ul>
      <li v-for="issue in issues" :key="issue.number">
        <NuxtLink :to="`/projects/${project.key}/issues/${issue.number}`">
          {{ project.key }}-{{ issue.number }} {{ issue.title }}
        </NuxtLink>
        ({{ issue.status }}, {{ issue.priority
        }}<template v-if="issue.assignee"> , {{ issue.assignee }}</template>)
        <small v-for="label in issue.labels" :key="label"> #{{ label }}</small>
      </li>
    </ul>
    <p v-if="issues?.length === 0">No issues match.</p>

    <h2>New issue</h2>
    <form @submit.prevent="openIssue">
      <input name="title" placeholder="Title" required />
      <textarea name="body" placeholder="Description" />
      <select name="priority">
        <option
          v-for="priority in ISSUE_PRIORITIES"
          :key="priority"
          :value="priority"
          :selected="priority === 'medium'"
        >
          {{ priority }}
        </option>
      </select>
      <input name="labels" placeholder="Labels, comma separated" />
      <button type="submit">Open issue</button>
      <p v-if="error" class="error">{{ error }}</p>
    </form>

    <h2>Import issues</h2>
    <form novalidate @submit.prevent="importIssues">
      <input name="file" type="file" accept=".txt,text/plain" />
      <button type="submit">Import</button>
      <p v-if="importError" class="error">{{ importError }}</p>
    </form>
  </main>
</template>
