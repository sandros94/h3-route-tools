<script setup lang="ts">
import type { TypedFetchOptions } from "nuxt/app";

const route = useRoute("projects-key-issues-number");
const routerParams = computed(() => ({ key: route.params.key, number: route.params.number }));
const { user } = useUserSession();

const { data: users } = useEndpointFetch("/api/users");
const { data: comments, refresh: refreshComments } = useEndpointFetch(
  "/api/projects/:key/issues/:number/comments",
  { routerParams },
);
const [{ data: project, error: projectError }, { data: issue, error: issueError }] =
  await Promise.all([
    useEndpointFetch("/api/projects/:key", {
      routerParams: computed(() => ({ key: route.params.key })),
    }),
    useEndpointFetch("/api/projects/:key/issues/:number", { routerParams }),
  ]);
const fetchError = projectError.value ?? issueError.value;

if (fetchError) {
  throw createError({ status: fetchError.status, statusText: fetchError.statusText, fatal: true });
}

const isEditing = ref(false);
const draft = reactive({
  title: "",
  body: "",
  priority: "medium" as IssuePriority,
  labels: "",
  assignee: "",
});
const error = ref<string>();

function startEditing() {
  if (!issue.value) return;
  const { title, body, priority, labels, assignee } = issue.value;

  Object.assign(draft, {
    title,
    body,
    priority,
    labels: labels.join(", "),
    assignee: assignee ?? "",
  });
  isEditing.value = true;
}

type IssuePatch = NonNullable<
  TypedFetchOptions<"/api/projects/:key/issues/:number", "patch">["body"]
>;

async function save(patch: IssuePatch) {
  const response = await $endpointFetch.raw("/api/projects/:key/issues/:number", {
    method: "PATCH",
    routerParams: routerParams.value,
    body: patch,
    ignoreResponseError: true,
  });

  if (response.status !== 200) {
    error.value = response._data?.message;
    return;
  }

  issue.value = response._data!;
  error.value = undefined;
  isEditing.value = false;
}

function saveDraft() {
  return save({
    ...draft,
    labels: splitLabels(draft.labels),
    assignee: draft.assignee || null,
  });
}

async function removeIssue() {
  if (!confirm("Delete this issue?")) return;

  await $endpointFetch("/api/projects/:key/issues/:number", {
    method: "DELETE",
    routerParams: routerParams.value,
  });
  await navigateTo(`/projects/${route.params.key}`);
}

// A comment is plain text, checked with the endpoint's own schema before sending it
const commentSchemas = getEndpointSchemas("/api/projects/:key/issues/:number/comments");
const commentError = ref<string>();

async function addComment(event: SubmitEvent) {
  const form = event.currentTarget;
  if (!(form instanceof HTMLFormElement)) return;

  const validation = await commentSchemas.POST.text["~standard"].validate(
    String(new FormData(form).get("body")),
  );
  commentError.value = validation.issues?.[0]?.message;
  if (validation.issues) return;

  await $endpointFetch("/api/projects/:key/issues/:number/comments", {
    method: "POST",
    routerParams: routerParams.value,
    headers: { "content-type": "text/plain" },
    body: validation.value,
  });
  form.reset();
  await refreshComments();
}
</script>

<template>
  <main v-if="project && issue">
    <p>
      <NuxtLink :to="`/projects/${project.key}`">{{ project.key }} · {{ project.name }}</NuxtLink>
    </p>

    <template v-if="!isEditing">
      <h1>{{ project.key }}-{{ issue.number }} {{ issue.title }}</h1>
      <p>
        {{ issue.status }} · {{ issue.priority }} · assigned to {{ issue.assignee ?? "nobody" }} ·
        opened by {{ issue.author }}
        <small v-for="label in issue.labels" :key="label"> #{{ label }}</small>
      </p>
      <p>{{ issue.body }}</p>
      <p>
        <button type="button" @click="startEditing">Edit</button>
        <button v-if="issue.status !== 'closed'" type="button" @click="save({ status: 'closed' })">
          Close
        </button>
        <button v-else type="button" @click="save({ status: 'open' })">Reopen</button>
        <button v-if="project.owner === user?.username" type="button" @click="removeIssue">
          Delete
        </button>
      </p>
    </template>

    <form v-else @submit.prevent="saveDraft">
      <input v-model="draft.title" placeholder="Title" required />
      <textarea v-model="draft.body" placeholder="Description" />
      <select v-model="draft.priority">
        <option v-for="priority in ISSUE_PRIORITIES" :key="priority" :value="priority">
          {{ priority }}
        </option>
      </select>
      <select v-model="draft.assignee">
        <option value="">nobody</option>
        <option v-for="member in users" :key="member.id" :value="member.username">
          {{ member.username }}
        </option>
      </select>
      <input v-model="draft.labels" placeholder="Labels, comma separated" />
      <p>
        <button type="submit">Save</button>
        <button type="button" @click="isEditing = false">Cancel</button>
      </p>
    </form>
    <p v-if="error" class="error">{{ error }}</p>

    <h2>Comments</h2>
    <article v-for="entry in comments" :key="entry.id">
      <p><strong>{{ entry.author }}</strong> <small>{{ entry.createdAt }}</small></p>
      <p>{{ entry.body }}</p>
    </article>
    <form novalidate @submit.prevent="addComment">
      <textarea name="body" placeholder="Leave a comment" />
      <button type="submit">Comment</button>
      <p v-if="commentError" class="error">{{ commentError }}</p>
    </form>
  </main>
</template>
