import { Schema } from "effect";
import { HTTPError } from "h3";
import { defineEndpoint } from "h3-route-tools";

import { stock } from "./store.ts";
import type { Stock } from "./store.ts";

const Level = Schema.Struct({
  sku: Schema.String,
  onHand: Schema.Int,
  reserved: Schema.Int,
  available: Schema.Int,
}).annotate({ openapiRef: "StockLevel" });

const SkuParams = Schema.Struct({ sku: Schema.String });

function level(entry: Stock) {
  return { ...entry, available: entry.onHand - entry.reserved };
}

function requireStock(sku: string): Stock {
  const entry = stock.get(sku);
  if (!entry) throw HTTPError.status(404, "Not Found", { message: `No stock for ${sku}` });
  return entry;
}

export const lowStock = defineEndpoint({
  method: "GET",
  openapi: { tags: ["inventory"] },
  validate: {
    query: Schema.toStandardSchemaV1(
      Schema.Struct({ below: Schema.optionalKey(Schema.FiniteFromString) }),
    ),
    response: Schema.toStandardSchemaV1(Schema.Array(Level)),
  },
  handler: (event) => {
    const { below = 5 } = event.context.validated.query;
    return [...stock.values()].map(level).filter(({ available }) => available < below);
  },
});

export const stockLevel = defineEndpoint({
  validate: { params: Schema.toStandardSchemaV1(SkuParams) },
  openapi: { tags: ["inventory"] },
  get: {
    validate: { response: Schema.toStandardSchemaV1(Level) },
    handler: (event) => level(requireStock(event.context.validated.params.sku)),
  },
  put: {
    validate: {
      body: Schema.toStandardSchemaV1(
        Schema.Struct({ onHand: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
      ),
      response: Schema.toStandardSchemaV1(Level),
    },
    handler: async (event) => {
      const entry = requireStock(event.context.validated.params.sku);
      entry.onHand = (await event.req.json()).onHand;
      return level(entry);
    },
  },
});
