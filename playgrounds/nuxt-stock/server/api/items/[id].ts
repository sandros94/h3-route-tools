export default defineEndpoint({
  get: { handler: () => ({ id: 1, title: "first" }) },
  delete: { handler: () => ({ deleted: true }) },
});
