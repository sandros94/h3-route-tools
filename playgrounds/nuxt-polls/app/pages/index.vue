<script setup lang="ts">
/** The polls of a page of the list. */
const PAGE_SIZE = 20;

const status = ref<PollStatus>();
const offset = ref(0);
const { data: polls, refresh } = useFetch("/api/polls", {
  query: { status, limit: PAGE_SIZE, offset },
});

function show(next: PollStatus | undefined) {
  status.value = next;
  offset.value = 0;
}

const optionCount = ref<number>(POLL_OPTIONS.min);
const error = ref<string>();

async function create(event: SubmitEvent) {
  const form = event.currentTarget;
  if (!(form instanceof HTMLFormElement)) return;

  const fields = new FormData(form);
  const question = String(fields.get("question"));
  const options = fields.getAll("options").map(String);
  const closing = fields.get("closesAt");
  const closesAt =
    typeof closing === "string" && closing ? new Date(closing).toISOString() : undefined;

  const previous = polls.value;
  if (status.value !== "closed" && offset.value === 0) {
    // Shown until the server answers, with no id yet.
    const draft = {
      id: 0,
      question,
      options: options.map((label) => ({ label, votes: 0 })),
      status: "open" as const,
      closesAt: closesAt ?? null,
      createdAt: new Date().toISOString(),
    };
    polls.value = [draft, ...(previous ?? [])];
  }
  error.value = undefined;
  try {
    await $fetch("/api/polls", {
      method: "POST",
      body: { question, options, closesAt },
      onResponseError({ response }) {
        const issues: { message: string }[] = response._data?.data?.issues ?? [];
        error.value = issues.map((issue) => issue.message).join(", ") || response._data?.message;
      },
    });
    form.reset();
    optionCount.value = POLL_OPTIONS.min;
    await refresh();
  } catch (cause) {
    polls.value = previous;
    if (!error.value) throw cause;
  }
}
</script>

<template>
  <main>
    <nav>
      <button type="button" :disabled="!status" @click="show(undefined)">All</button>
      <button
        v-for="option in POLL_STATUSES"
        :key="option"
        type="button"
        :disabled="status === option"
        @click="show(option)"
      >
        {{ option }}
      </button>
    </nav>

    <ul>
      <li v-for="poll in polls" :key="poll.id">
        <NuxtLink v-if="poll.id" :to="`/polls/${poll.id}`">{{ poll.question }}</NuxtLink>
        <template v-else>{{ poll.question }}</template>
        ({{ poll.id ? poll.status : "saving…" }})
      </li>
    </ul>
    <p v-if="polls?.length === 0">No polls here.</p>
    <nav>
      <button type="button" :disabled="offset === 0" @click="offset -= PAGE_SIZE">Newer</button>
      <button
        type="button"
        :disabled="(polls?.length ?? 0) < PAGE_SIZE"
        @click="offset += PAGE_SIZE"
      >
        Older
      </button>
    </nav>

    <h2>New poll</h2>
    <form @submit.prevent="create">
      <input name="question" placeholder="Question" required />
      <input
        v-for="index in optionCount"
        :key="index"
        name="options"
        :placeholder="`Option ${index}`"
        required
      />
      <button type="button" :disabled="optionCount >= POLL_OPTIONS.max" @click="optionCount++">
        Add an option
      </button>
      <label>Closes at <input name="closesAt" type="datetime-local" /></label>
      <button type="submit">Create</button>
      <p v-if="error" class="error">{{ error }}</p>
    </form>
  </main>
</template>
