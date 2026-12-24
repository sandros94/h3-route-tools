export default defineEndpoint({
  openapi: { tags: ["auth"], summary: "Check the fields of a new account against the data" },
  validate: {
    body: SignUpCheck,
    response: SignUpIssues,
  },

  handler: async (event) => checkSignUp(await event.validated.body()),
});
