import { HTTPError } from "h3";
import { defineEndpoint } from "h3-route-tools";
import * as S from "sury";

import { requireProduct } from "./products.ts";
import { CURRENCY } from "./store.ts";

declare module "sury" {
  interface JSONSchema {
    openapiRef?: string;
  }
}

S.enableStandardJSONSchema();

const Currency = S.string.with(S.pattern, /^[A-Z]{3}$/);

const Sku = S.extendJSONSchema(S.string.with(S.pattern, /^[A-Z0-9-]{3,32}$/), {
  openapiRef: "Sku",
});

const Money = S.extendJSONSchema(
  S.strict(S.schema({ amount: S.integer.with(S.gte, 0), currency: Currency })),
  { openapiRef: "Money" },
);

const Quantity = S.integer.with(S.gte, 1);

export const createQuote = defineEndpoint({
  method: "POST",
  openapi: { operationId: "createQuote", tags: ["quotes"] },
  validate: {
    body: S.schema({
      currency: Currency,
      lines: S.array(S.schema({ sku: Sku, quantity: Quantity })).with(S.nonEmpty),
    }),
    response: S.schema({
      lines: S.array(S.schema({ sku: Sku, quantity: Quantity, unitPrice: Money, total: Money })),
      total: Money,
    }),
  },
  handler: async (event) => {
    const { currency, lines } = await event.req.json();
    if (currency !== CURRENCY) {
      throw HTTPError.status(422, "Unprocessable Content", {
        message: `Quotes are in ${CURRENCY}`,
      });
    }
    const quoted = lines.map(({ sku, quantity }) => {
      const { price } = requireProduct(sku);
      return {
        sku,
        quantity,
        unitPrice: price,
        total: { ...price, amount: price.amount * quantity },
      };
    });
    const amount = quoted.reduce((sum, line) => sum + line.total.amount, 0);
    return { lines: quoted, total: { amount, currency } };
  },
});
