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
    const { params, body } = getEndpointInput(event);
    const { option } = await body();

    if (await tryVote(params.id, option)) return requirePoll(params.id);

    const poll = await requirePoll(params.id); // failure path only: throws the 404
    if (poll.status === "closed") {
      throw HTTPError.status(409, "Conflict", { message: "The poll is closed" });
    }

    throw HTTPError.status(422, "Unprocessable Content", { message: `No option ${option}` });
  },
});

/** Counts a vote for an option of a poll still open, resolving to whether there was such an option. */
async function tryVote(pollId: number, option: number): Promise<boolean> {
  const { rows } = await useDatabase().sql<{ rows: { votes: number }[] }> /* sql */ `
    UPDATE pollOptions SET votes = votes + 1
    WHERE pollId = ${pollId} AND position = ${option}
      AND pollId IN (
        SELECT id FROM polls WHERE closesAt IS NULL OR closesAt > ${new Date().toISOString()}
      )
    RETURNING votes
  `;
  return rows.length > 0;
}
