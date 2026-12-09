<script setup lang="ts">
import type { TypedServerError } from "nuxt/app";

const { id } = useRoute("polls-id").params;

const { data: poll, error: pollError } = await useFetch(`/api/polls/${id}`);

if (pollError.value) {
  throw createError({
    status: pollError.value.status,
    statusText: pollError.value.statusText,
    fatal: true,
  });
}

const totalVotes = computed(
  () => poll.value?.options.reduce((sum, { votes }) => sum + votes, 0) ?? 0,
);

const error = ref<string>();

async function vote(option: number) {
  error.value = undefined;

  try {
    poll.value = await $fetch(`/api/polls/${id}/votes`, {
      method: "POST",
      body: { option },
      onResponseError({ response }) {
        const body: TypedServerError<"/api/polls/:id/votes", "post"> = response._data;
        error.value = body.message;
      },
    });
  } catch (cause) {
    if (!error.value) throw cause;
  }
}
</script>

<template>
  <main v-if="poll" class="space-y-4">
    <h1 class="text-2xl font-semibold">{{ poll.question }}</h1>
    <p v-if="poll.closesAt" class="text-muted">
      {{ poll.status === "open" ? "Closes" : "Closed" }}
      {{ new Date(poll.closesAt).toLocaleString() }}
    </p>
    <ul class="space-y-2">
      <li v-for="(option, index) in poll.options" :key="index" class="flex items-center gap-3">
        <UButton v-if="poll.status === 'open'" size="sm" @click="vote(index)">Vote</UButton>
        <span class="flex-1">{{ option.label }}: {{ option.votes }}</span>
        <meter :value="option.votes" :max="totalVotes || 1" />
      </li>
    </ul>
    <p v-if="error" class="text-error">{{ error }}</p>
  </main>
</template>
