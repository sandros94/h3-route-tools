<script setup lang="ts">
const { loggedIn, user, clear } = useUserSession();

async function logOut() {
  await clear();
  await navigateTo("/login");
}
</script>

<template>
  <header>
    <NuxtLink to="/"><strong>Tracker</strong></NuxtLink>
    <nav v-if="loggedIn">
      <span>{{ user?.username }}</span>
      <button type="button" @click="logOut">Log out</button>
    </nav>
    <nav v-else>
      <NuxtLink to="/login">Log in</NuxtLink>
      <NuxtLink to="/signup">Sign up</NuxtLink>
    </nav>
  </header>
  <NuxtPage />
</template>

<style>
body {
  font-family: system-ui, sans-serif;
  max-width: 48rem;
  margin: 0 auto;
  padding: 1rem;
}
header,
nav {
  display: flex;
  gap: 1rem;
  align-items: center;
  justify-content: space-between;
}
form {
  display: grid;
  gap: 0.5rem;
  margin: 1rem 0;
}
.error {
  color: #b60205;
}
</style>
