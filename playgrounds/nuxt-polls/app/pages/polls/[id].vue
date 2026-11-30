<script setup lang="ts">
const route = useRoute();
const id = route.params.id as string;

const { data: poll, error: failed } = await useFetch(`/api/polls/${id}`);
if (failed.value) {
  throw createError({
    status: failed.value.status,
    statusText: failed.value.statusText,
    fatal: true,
  });
}
const total = computed(() => poll.value?.options.reduce((sum, { votes }) => sum + votes, 0) ?? 0);
const error = ref<string>();

async function vote(option: number) {
  error.value = undefined;
  try {
    poll.value = await $fetch(`/api/polls/${id}/votes`, {
      method: "POST",
      body: { option },
      onResponseError({ response }) {
        error.value = response._data?.message;
      },
    });
  } catch (cause) {
    if (!error.value) throw cause;
  }
}
</script>

<template>
  <main v-if="poll">
    <h1>{{ poll.question }}</h1>
    <p v-if="poll.closesAt">
      {{ poll.status === "open" ? "Closes" : "Closed" }}
      {{ new Date(poll.closesAt).toLocaleString() }}
    </p>
    <ul>
      <li v-for="(option, index) in poll.options" :key="index">
        <button v-if="poll.status === 'open'" type="button" @click="vote(index)">Vote</button>
        {{ option.label }}: {{ option.votes }}
        <meter :value="option.votes" :max="total || 1" />
      </li>
    </ul>
    <p v-if="error" class="error">{{ error }}</p>
  </main>
</template>
