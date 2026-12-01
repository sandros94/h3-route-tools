<script setup lang="ts">
import { Field, FieldArray, Form, insert, remove, reset, setErrors, useForm } from "@formisch/vue";
import type { SubmitHandler } from "@formisch/vue";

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

// The schema the endpoint validates the new poll with, checked here before sending it
const { POST } = useEndpointSchemas("/api/polls");
const schema = POST.body["application/json"];
const pollForm = useForm({
  schema,
  initialInput: { options: Array.from({ length: POLL_OPTIONS.min }, () => "") },
});

const create: SubmitHandler<typeof schema> = async (poll) => {
  const previous = polls.value;
  if (status.value !== "closed" && offset.value === 0) {
    // Shown until the server answers, with no id yet.
    const draft = {
      id: 0,
      question: poll.question,
      options: poll.options.map((label) => ({ label, votes: 0 })),
      status: "open" as const,
      closesAt: poll.closesAt ?? null,
      createdAt: new Date().toISOString(),
    };
    polls.value = [draft, ...(previous ?? [])];
  }
  let message: string | undefined;
  try {
    await $fetch("/api/polls", {
      method: "POST",
      body: poll,
      onResponseError({ response }) {
        const issues: { message: string }[] = response._data?.data?.issues ?? [];
        message = issues.map((issue) => issue.message).join(", ") || response._data?.message;
      },
    });
    reset(pollForm);
    await refresh();
  } catch (cause) {
    polls.value = previous;
    if (!message) throw cause;
    setErrors(pollForm, { errors: [message] });
  }
};

/** The value of a `datetime-local` input for a timestamp, in the browser's time zone. */
function localInput(timestamp: string | undefined): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** The timestamp of a `datetime-local` input, read in the browser's time zone. */
function timestampOf(event: Event): string | undefined {
  const { value } = event.target as HTMLInputElement;
  return value ? new Date(value).toISOString() : undefined;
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
    <Form :of="pollForm" @submit="create">
      <Field v-slot="field" :of="pollForm" :path="['question']">
        <input v-model="field.input" v-bind="field.props" placeholder="Question" />
        <p v-if="field.errors" class="error">{{ field.errors[0] }}</p>
      </Field>
      <FieldArray v-slot="list" :of="pollForm" :path="['options']">
        <Field
          v-for="(item, index) in list.items"
          :key="item"
          v-slot="field"
          :of="pollForm"
          :path="['options', index]"
        >
          <div class="option">
            <input
              v-model="field.input"
              v-bind="field.props"
              :placeholder="`Option ${index + 1}`"
            />
            <button
              type="button"
              :disabled="list.items.length <= POLL_OPTIONS.min"
              @click="remove(pollForm, { path: ['options'], at: index })"
            >
              Remove
            </button>
          </div>
          <p v-if="field.errors" class="error">{{ field.errors[0] }}</p>
        </Field>
        <button
          type="button"
          :disabled="list.items.length >= POLL_OPTIONS.max"
          @click="insert(pollForm, { path: ['options'], initialInput: '' })"
        >
          Add an option
        </button>
        <p v-if="list.errors" class="error">{{ list.errors[0] }}</p>
      </FieldArray>
      <Field v-slot="field" :of="pollForm" :path="['closesAt']">
        <label>
          Closes at
          <input
            v-bind="field.props"
            type="datetime-local"
            :value="localInput(field.input)"
            @input="field.input = timestampOf($event)"
          />
        </label>
        <p v-if="field.errors" class="error">{{ field.errors[0] }}</p>
      </Field>
      <button type="submit" :disabled="pollForm.isSubmitting">Create</button>
      <p v-if="pollForm.errors" class="error">{{ pollForm.errors[0] }}</p>
    </Form>
  </main>
</template>
