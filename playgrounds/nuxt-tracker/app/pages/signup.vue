<script setup lang="ts">
const { fetch: refreshSession } = useUserSession();
const error = ref<string>();

async function signup(event: SubmitEvent) {
  const form = event.currentTarget;
  if (!(form instanceof HTMLFormElement)) return;

  const fields = new FormData(form);
  const res = await $endpointFetch.raw("/api/auth/signup", {
    method: "POST",
    body: { username: String(fields.get("username")), password: String(fields.get("password")) },
    ignoreResponseError: true,
  });
  if (res.status !== 201) {
    error.value = res._data?.message;
    return;
  }
  await refreshSession();
  await navigateTo("/");
}
</script>

<template>
  <main>
    <h1>Sign up</h1>
    <form @submit.prevent="signup">
      <input
        name="username"
        placeholder="Username (3 to 20 of a-z, 0-9, - or _)"
        autocomplete="username"
        required
      />
      <input
        name="password"
        type="password"
        placeholder="Password (8 characters or more)"
        autocomplete="new-password"
        minlength="8"
        required
      />
      <button type="submit">Create account</button>
      <p v-if="error" class="error">{{ error }}</p>
    </form>
    <p>Have an account? <NuxtLink to="/login">Log in</NuxtLink></p>
  </main>
</template>
