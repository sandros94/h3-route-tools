import { defineEndpoint } from "h3-route-tools";
import * as v from "valibot";

import { Order, OrderJSONSchema, orders } from "../../orders.ts";

const encoder = new TextEncoder();

function ndjson(): ReadableStream<Uint8Array> {
  const rows = orders.values();
  return new ReadableStream({
    pull(controller) {
      const next = rows.next();
      if (next.done) return controller.close();
      const { paymentToken: _, ...order } = next.value;
      controller.enqueue(encoder.encode(`${JSON.stringify(order)}\n`));
    },
  });
}

export default defineEndpoint({
  method: "GET",
  validate: {
    query: v.object({ format: v.optional(v.picklist(["json", "ndjson"]), "json") }),
    response: { 200: v.array(Order) },
  },
  stream: { response: { 200: { "application/x-ndjson": OrderJSONSchema } } },
  handler: (event) => {
    if (event.context.validated.query.format === "json") return orders;
    event.res.headers.set("content-type", "application/x-ndjson");
    return ndjson();
  },
});
