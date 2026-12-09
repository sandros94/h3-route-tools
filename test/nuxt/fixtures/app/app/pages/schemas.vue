<script setup lang="ts">
const { POST: order } = getEndpointSchemas("/api/orders");
const invalid = await order.body["application/json"]["~standard"].validate({
  sku: "",
  quantity: 0,
});
const valid = await order.body["application/json"]["~standard"].validate({
  sku: "mug",
  quantity: 1,
});

const { POST: notes } = getEndpointSchemas("/api/notes");
const invalidNote = await notes.body["application/json"]["~standard"].validate({ note: "" });
</script>

<template>
  <main>
    <p id="invalid">{{ invalid.issues?.length ?? 0 }}</p>
    <p id="valid">{{ valid.issues ? "no" : "yes" }}</p>
    <p id="json">{{ order.json === order.body["application/json"] }}</p>
    <p id="form-data">{{ order.formData === undefined }}</p>
    <p id="note-media">{{ Object.keys(notes.body).join(",") }}</p>
    <p id="note-invalid">{{ invalidNote.issues?.length ?? 0 }}</p>
  </main>
</template>
