import { useDatabase } from "nitro/database";
import { HTTPError } from "nitro/h3";
import * as v from "valibot";

export default defineEndpoint({
  validate: {
    params: PollParams,
    body: v.object({ option: v.pipe(v.number(), v.integer(), v.minValue(0)) }),
    response: { 200: Poll, 404: APIError, 409: APIError, 422: APIError },
  },

  handler: async (event) => {
    const poll = await requirePoll(getEndpointInput(event).params.id);

    if (poll.status === "closed") {
      throw HTTPError.status(409, "Conflict", { message: "The poll is closed" });
    }

    const { option } = await event.req.json();
    const { changes } = await useDatabase().sql`
      UPDATE pollOptions SET votes = votes + 1 WHERE pollId = ${poll.id} AND position = ${option}
    `;

    if (!changes) {
      throw HTTPError.status(422, "Unprocessable Content", { message: `No option ${option}` });
    }

    return requirePoll(poll.id);
  },
});
