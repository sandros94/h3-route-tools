export default defineEndpoint({
  validate: {
    params: PollParams,
    response: { 200: Poll, 404: APIError },
  },

  handler: (event) => requirePoll(getEndpointInput(event).params.id),
});
