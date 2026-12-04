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
const fieldErrors = ref<Partial<Record<keyof typeof account, string>>>({});

/** Checks one field on its own, as it loses focus. */
async function checkField(field: keyof typeof account) {
  const validation = await SignUpForm.shape[field].safeParseAsync(account[field]);
  fieldErrors.value = { ...fieldErrors.value, [field]: validation.error?.issues[0]?.message };
}

const error = ref<string>();

async function signUp() {
  const validation = await SignUpForm.safeParseAsync(account);

  if (!validation.success) {
    const messages = z.flattenError(validation.error).fieldErrors;
    fieldErrors.value = { username: messages.username?.[0], password: messages.password?.[0] };
    return;
  }

  fieldErrors.value = {};

  const response = await $endpointFetch.raw("/api/auth/signup", {
    method: "POST",
    body: validation.data,
    ignoreResponseError: true,
  });

  if (response.status === 400 && response._data?.data) {
    fieldErrors.value = toFieldErrors((response._data.data as { issues: Issue[] }).issues);
    return;
  }

  if (response.status !== 201) {
    error.value = response._data?.message;
    return;
  }

  await refreshSession();
  await navigateTo("/");
}

/** One issue of a failed validation, as its `400` sends it. */
type Issue = { message: string; path?: (PropertyKey | { key: PropertyKey })[] };

/** The first message of each field among the issues of a failed validation. */
function toFieldErrors(issues: Issue[]): typeof fieldErrors.value {
  const messages: typeof fieldErrors.value = {};

  for (const { path = [], message } of issues) {
    const [segment] = path;
    const field = typeof segment === "object" ? segment?.key : segment;
    if (field === "username" || field === "password") messages[field] ??= message;
  }

  return messages;
}
</script>

<template>
  <main>
    <h1>Sign up</h1>
    <form novalidate @submit.prevent="signUp">
      <input
        v-model="account.username"
        name="username"
        placeholder="Username (3 to 20 of a-z, 0-9, - or _)"
        autocomplete="username"
        @blur="checkField('username')"
      />
      <p class="error field-error">{{ fieldErrors.username }}</p>
      <input
        v-model="account.password"
        name="password"
        type="password"
        placeholder="Password (8 characters or more)"
        autocomplete="new-password"
        @blur="checkField('password')"
      />
      <p class="error field-error">{{ fieldErrors.password }}</p>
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
