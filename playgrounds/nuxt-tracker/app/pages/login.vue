<script setup lang="ts">
const { fetch: refreshSession } = useUserSession();

const error = ref<string>();

async function logIn(event: SubmitEvent) {
  const form = event.currentTarget;
  if (!(form instanceof HTMLFormElement)) return;

  const fields = new FormData(form);
  const response = await $endpointFetch.raw("/api/auth/login", {
    method: "POST",
    body: { username: String(fields.get("username")), password: String(fields.get("password")) },
    ignoreResponseError: true,
  });

  if (response.status !== 200) {
    error.value = response._data?.message;
    return;
  }

  await refreshSession();
  await navigateTo("/");
}
</script>

<template>
  <main>
    <h1>Log in</h1>
    <form @submit.prevent="logIn">
      <input name="username" placeholder="Username" autocomplete="username" required />
      <input
        name="password"
        type="password"
        placeholder="Password"
        autocomplete="current-password"
        required
      />
      <button type="submit">Log in</button>
      <p v-if="error" class="error">{{ error }}</p>
    </form>
    <p>No account? <NuxtLink to="/signup">Sign up</NuxtLink></p>
  </main>
</template>
