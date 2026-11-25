import * as v from "valibot";

export const OrderStatus = v.picklist(["pending", "paid", "shipped"]);

export const Order = v.object({
  id: v.number(),
  customer: v.string(),
  status: OrderStatus,
  total: v.number(),
});
export type Order = v.InferOutput<typeof Order>;

export const OrderJSONSchema = {
  type: "object",
  required: ["id", "customer", "status", "total"],
  properties: {
    id: { type: "integer" },
    customer: { type: "string" },
    status: { enum: ["pending", "paid", "shipped"] },
    total: { type: "number" },
  },
} as const;

export const Problem = v.object({ message: v.string() });

const statuses = ["pending", "paid", "shipped"] as const;

export const orders = Array.from({ length: 12 }, (_, index) => ({
  id: index + 1,
  customer: `customer-${(index % 4) + 1}`,
  status: statuses[index % 3]!,
  total: (index + 1) * 25,
  paymentToken: `tok_${index + 1}`,
}));
