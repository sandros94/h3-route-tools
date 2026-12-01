<script setup lang="ts">
import { z } from "zod";

const { fetch: refreshSession } = useUserSession();

// The shared format checks, then the data checks the app asks the server for
const SignUpForm = SignUp.extend({
  username: SignUp.shape.username.check(async (ctx) => {
    const { username } = await $endpointFetch("/api/auth/_check", {
      method: "POST",
      body: { username: ctx.value },
    });
    if (username) ctx.issues.push({ code: "custom", message: username, input: ctx.value });
  }),
});

const account = reactive({ username: "", password: "" });
const errors = ref<{ username?: string; password?: string }>({});
const error = ref<string>();

/** Checks one field on its own, as it loses focus. */
async function check(field: keyof typeof account) {
  const result = await SignUpForm.shape[field].safeParseAsync(account[field]);
  errors.value = { ...errors.value, [field]: result.error?.issues[0]?.message };
}

async function signup() {
  const result = await SignUpForm.safeParseAsync(account);
  if (!result.success) {
    const { fieldErrors } = z.flattenError(result.error);
    errors.value = { username: fieldErrors.username?.[0], password: fieldErrors.password?.[0] };
    return;
  }
  errors.value = {};
  const res = await $endpointFetch.raw("/api/auth/signup", {
    method: "POST",
    body: result.data,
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
    <form novalidate @submit.prevent="signup">
      <input
        v-model="account.username"
        name="username"
        placeholder="Username (3 to 20 of a-z, 0-9, - or _)"
        autocomplete="username"
        @blur="check('username')"
      />
      <p class="error field-error">{{ errors.username }}</p>
      <input
        v-model="account.password"
        name="password"
        type="password"
        placeholder="Password (8 characters or more)"
        autocomplete="new-password"
        @blur="check('password')"
      />
      <p class="error field-error">{{ errors.password }}</p>
      <button type="submit">Create account</button>
      <p v-if="error" class="error">{{ error }}</p>
    </form>
    <p>Have an account? <NuxtLink to="/login">Log in</NuxtLink></p>
  </main>
</template>

<style scoped>
/* A field's message keeps its line, so checking a field as it loses focus never moves the button under the pointer */
.field-error {
  min-height: 1lh;
  margin: 0;
}
</style>
