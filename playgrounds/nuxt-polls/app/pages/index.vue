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

// The schema the endpoint validates the new poll with, rendered and checked here before sending it
const { POST } = useEndpointSchemas("/api/polls");
const schema = POST.body["application/json"];
const autoForm = useTemplateRef("autoForm");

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
    if (autoForm.value) reset(autoForm.value.form);
    await refresh();
  } catch (cause) {
    polls.value = previous;
    if (!message || !autoForm.value) throw cause;
    setErrors(autoForm.value.form, { errors: [message] });
  }
};

/** The value of a `datetime-local` input for a timestamp, in the browser's time zone. */
function localInput(timestamp: string | undefined): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** The timestamp of a `datetime-local` input, read in the browser's time zone. */
function timestampOf(value: string | number): string | undefined {
  return value ? new Date(String(value)).toISOString() : undefined;
}
</script>

<template>
  <main class="space-y-6">
    <nav class="flex gap-2">
      <UButton :disabled="!status" variant="outline" @click="show(undefined)">All</UButton>
      <UButton
        v-for="option in POLL_STATUSES"
        :key="option"
        :disabled="status === option"
        variant="outline"
        @click="show(option)"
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
      <UButton :disabled="offset === 0" variant="ghost" @click="offset -= PAGE_SIZE">
        Newer
      </UButton>
      <UButton
        :disabled="(polls?.length ?? 0) < PAGE_SIZE"
        variant="ghost"
        @click="offset += PAGE_SIZE"
      >
        Older
      </UButton>
    </nav>

    <h2 class="text-lg font-semibold">New poll</h2>
    <FAutoForm
      ref="autoForm"
      :schema
      :initial-input="{ options: Array.from({ length: POLL_OPTIONS.min }, () => '') }"
      :field-config="{
        question: { placeholder: 'What should we vote on?' },
        options: { label: 'Options' },
        closesAt: { label: 'Closes at' },
      }"
      @submit="create"
    >
      <!-- The endpoint takes an ISO timestamp, a datetime-local input reads local time -->
      <template #field:closesAt="{ field, form }">
        <FField v-slot="closes" :of="form" :path="['closesAt']">
          <UFormField :label="field.label" :error="closes.errors?.[0]">
            <UInput
              v-bind="closes.props"
              type="datetime-local"
              :model-value="localInput(closes.input)"
              @update:model-value="closes.input = timestampOf($event)"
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
