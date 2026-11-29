export default defineEndpoint({
  method: "GET",

  handler: (): { id: number } => ({ id: 1 }),
});
