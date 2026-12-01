<template>
  <header>
    <NuxtLink to="/"><strong>Polls</strong></NuxtLink>
  </header>
  <NuxtPage />
</template>

<style>
body {
  font-family: system-ui, sans-serif;
  max-width: 40rem;
  margin: 0 auto;
  padding: 1rem;
}
form {
  display: grid;
  gap: 0.5rem;
  margin: 1rem 0;
}
.option {
  display: flex;
  gap: 0.5rem;
}
.option input {
  flex: 1;
}
.error {
  color: #b60205;
}
</style>
