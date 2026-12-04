<script setup lang="ts">
import type { InvalidBodyErrorWire, ValidationErrorWire } from "h3-route-tools";
import type { TypedServerError } from "nuxt/app";

const { data: stats, refresh: refreshStats } = useFetch("/api/stats");

const status = ref<PollStatus>();
const offset = ref(0);
const {
  data: polls,
  error: pollsError,
  refresh,
} = await useFetch("/api/polls", {
  query: { status, limit: POLL_PAGE_SIZE, offset },
});

if (pollsError.value) {
  throw createError({
    status: pollsError.value.status,
    statusText: pollsError.value.statusText,
    fatal: true,
  });
}

function showStatus(selected: PollStatus | undefined) {
  status.value = selected;
  offset.value = 0;
}

// The schema the endpoint validates the new poll with, rendered and checked here before sending it
const NewPoll = getEndpointSchemas("/api/polls").POST.json;
const autoForm = useTemplateRef("autoForm");

const addPoll: SubmitHandler<typeof NewPoll> = async (poll) => {
  const previousPolls = polls.value;

  if (status.value !== "closed" && offset.value === 0) {
    // Shown until the server answers, with no id yet.
    polls.value = [
      {
        id: 0,
        question: poll.question,
        options: poll.options.map((label) => ({ label, votes: 0 })),
        status: "open" as const,
        closesAt: poll.closesAt ?? null,
        createdAt: new Date().toISOString(),
      },
      ...(previousPolls ?? []),
    ];
  }

  let message: string | undefined;
  try {
    await $fetch("/api/polls", {
      method: "POST",
      body: poll,
      onResponseError({ response }) {
        const error: TypedServerError<"/api/polls", "post"> = response._data;
        message = error.message;

        if (response.status === 400) {
          const { data }: ValidationErrorWire | InvalidBodyErrorWire = response._data;
          message = data?.issues.map((issue) => issue.message).join(", ") || message;
        }
      },
    });

    if (autoForm.value) reset(autoForm.value.form);
    await Promise.all([refresh(), refreshStats()]);
  } catch (cause) {
    polls.value = previousPolls;

    if (!message || !autoForm.value) throw cause;
    setErrors(autoForm.value.form, { errors: [message] });
  }
};

/** The value of a `datetime-local` input for a timestamp, in the browser's time zone. */
function toLocalInput(timestamp: string | undefined): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** The timestamp of a `datetime-local` input, read in the browser's time zone. */
function toTimestamp(input: string | number): string | undefined {
  return input ? new Date(String(input)).toISOString() : undefined;
}
</script>

<template>
  <main class="space-y-6">
    <p v-if="stats" class="text-muted">{{ stats.open }} open, {{ stats.closed }} closed</p>

    <nav class="flex gap-2">
      <UButton :disabled="!status" variant="outline" @click="showStatus(undefined)">All</UButton>
      <UButton
        v-for="option in POLL_STATUSES"
        :key="option"
        :disabled="status === option"
        variant="outline"
        @click="showStatus(option)"
      >
        {{ option }}
      </UButton>
    </nav>

    <ul class="space-y-1">
      <li v-for="poll in polls" :key="poll.id">
        <NuxtLink v-if="poll.id" :to="`/polls/${poll.id}`" class="underline">
          {{ poll.question }}
        </NuxtLink>
        <template v-else>{{ poll.question }}</template>
        ({{ poll.id ? poll.status : "saving…" }})
      </li>
    </ul>
    <p v-if="polls?.length === 0" class="text-muted">No polls here.</p>
    <nav class="flex gap-2">
      <UButton :disabled="offset === 0" variant="ghost" @click="offset -= POLL_PAGE_SIZE">
        Newer
      </UButton>
      <UButton
        :disabled="(polls?.length ?? 0) < POLL_PAGE_SIZE"
        variant="ghost"
        @click="offset += POLL_PAGE_SIZE"
      >
        Older
      </UButton>
    </nav>

    <h2 class="text-lg font-semibold">New poll</h2>
    <FAutoForm
      ref="autoForm"
      :schema="NewPoll"
      :initial-input="{ options: Array.from({ length: POLL_OPTION_COUNT.min }, () => '') }"
      :field-config="{
        question: { placeholder: 'What should we vote on?' },
        options: { label: 'Options' },
        closesAt: { label: 'Closes at' },
      }"
      @submit="addPoll"
    >
      <!-- The endpoint takes an ISO timestamp, a datetime-local input reads local time -->
      <template #field:closesAt="{ field, form }">
        <FField v-slot="closes" :of="form" :path="['closesAt']">
          <UFormField :label="field.label" :error="closes.errors?.[0]">
            <UInput
              v-bind="closes.props"
              type="datetime-local"
              :model-value="toLocalInput(closes.input)"
              @update:model-value="closes.input = toTimestamp($event)"
            />
          </UFormField>
        </FField>
      </template>

      <template #actions="{ form }">
        <UButton type="submit" :loading="form.isSubmitting">Create</UButton>
      </template>
    </FAutoForm>
  </main>
</template>
