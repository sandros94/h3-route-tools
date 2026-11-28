import { EventStream } from "nitro/h3";
import { defineEndpoint } from "h3-route-tools";
import * as v from "valibot";

import { Problem } from "../../../orders.ts";

const jobs = new Set(["reindex", "export"]);

export default defineEndpoint({
  method: "GET",
  validate: {
    params: v.object({ id: v.string() }),
    response: { 404: Problem },
  },
  stream: { response: { 200: { "text/event-stream": { type: "object" } } } },
  handler: (event) => {
    const { id } = event.context.validated.params;
    if (!jobs.has(id)) {
      event.res.status = 404;
      return { message: `Unknown job ${id}`, hint: "not part of the contract" };
    }
    const stream = new EventStream(event);
    void (async () => {
      for (const percent of [0, 25, 50, 75, 100]) {
        await stream.push({ event: "progress", data: JSON.stringify({ id, percent }) });
      }
      await stream.close();
    })();
    return stream;
  },
});
