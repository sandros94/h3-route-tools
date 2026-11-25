import { defineEndpoint } from "h3-route-tools";
import * as v from "valibot";

import { Order, OrderStatus, orders } from "../../orders.ts";

export default defineEndpoint({
  method: "QUERY",
  validate: {
    body: v.object({
      status: v.optional(OrderStatus),
      minTotal: v.optional(v.number(), 0),
      limit: v.optional(v.pipe(v.number(), v.integer(), v.maxValue(50)), 10),
    }),
    response: v.array(Order),
  },
  handler: async (event) => {
    const { status, minTotal, limit } = await event.req.json();
    return orders
      .filter((order) => (!status || order.status === status) && order.total >= minTotal)
      .slice(0, limit);
  },
});
