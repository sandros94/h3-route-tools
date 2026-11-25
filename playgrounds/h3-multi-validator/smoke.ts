import { deepStrictEqual } from "node:assert/strict";

import { generateOpenAPIDocument, getRouteEntries } from "h3-route-tools/openapi";

import { openAPIErrors } from "../../test/openapi/oas-validator.ts";
import { app } from "./app.ts";
import { openapi } from "./openapi.ts";

const checks: [name: string, run: () => Promise<void>][] = [];
const check = (name: string, run: () => Promise<void>) => checks.push([name, run]);

async function call(path: string, init?: { method?: string; body?: unknown }) {
  const res = await app.request(path, {
    method: init?.method,
    ...(init?.body !== undefined && {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(init.body),
    }),
  });
  return { status: res.status, body: await res.json() };
}

check("zod: products page through coerced query numbers", async () => {
  const { status, body } = await call("/products?page=2&limit=3");
  deepStrictEqual([status, body.items.length, body.page, body.total], [200, 1, 2, 4]);
  deepStrictEqual((await call("/products?page=0")).status, 400);
  deepStrictEqual((await call("/products/hp-100")).status, 400);
  deepStrictEqual((await call("/products/HP-100")).body.price, { amount: 14900, currency: "EUR" });
});

check("valibot: categories and strict prices", async () => {
  const created = await call("/categories", { method: "POST", body: { id: "mics", name: "Mics" } });
  deepStrictEqual([created.status, created.body.parentId], [201, null]);
  deepStrictEqual(
    (await call("/categories", { method: "POST", body: { id: "mics", name: "Mics" } })).status,
    409,
  );
  deepStrictEqual((await call("/categories")).body.length, 4);
  const price = { amount: 2490, currency: "EUR" };
  deepStrictEqual((await call("/products/CBL-3M/price", { method: "PUT", body: price })).body, {
    sku: "CBL-3M",
    price,
  });
  const extra = { ...price, vat: true };
  deepStrictEqual(
    (await call("/products/CBL-3M/price", { method: "PUT", body: extra })).status,
    400,
  );
});

check("arktype: reviews and the legacy price history", async () => {
  const review = { rating: 4, title: "Solid", body: "Good cable." };
  const created = await call("/products/CBL-3M/reviews", { method: "POST", body: review });
  deepStrictEqual([created.status, created.body.sku], [201, "CBL-3M"]);
  const tooHigh = await call("/products/CBL-3M/reviews", {
    method: "POST",
    body: { ...review, rating: 6 },
  });
  deepStrictEqual(tooHigh.status, 400);
  deepStrictEqual((await call("/products/CBL-3M/reviews")).body.length, 1);
  deepStrictEqual((await call("/products/HP-100/price-history")).body[0], {
    at: "2026-01-01",
    price: { amount: 159, currency: "EUR" },
  });
});

check("effect: stock levels decode their query and body", async () => {
  deepStrictEqual((await call("/inventory?below=9")).body.length, 4);
  deepStrictEqual((await call("/inventory?below=many")).status, 400);
  deepStrictEqual(
    (await call("/inventory/HP-100", { method: "PUT", body: { onHand: -1 } })).status,
    400,
  );
  const updated = await call("/inventory/HP-100", { method: "PUT", body: { onHand: 3 } });
  deepStrictEqual([updated.status, updated.body.available], [200, 1]);
  deepStrictEqual(
    (await call("/inventory")).body.map(({ sku }: { sku: string }) => sku),
    ["HP-100"],
  );
});

check("sury: quotes", async () => {
  const lines = [{ sku: "HP-200", quantity: 2 }];
  const quote = await call("/quotes", { method: "POST", body: { currency: "EUR", lines } });
  deepStrictEqual([quote.status, quote.body.total], [200, { amount: 45800, currency: "EUR" }]);
  deepStrictEqual(
    (await call("/quotes", { method: "POST", body: { currency: "USD", lines } })).status,
    422,
  );
  deepStrictEqual(
    (await call("/quotes", { method: "POST", body: { currency: "EUR", lines: [] } })).status,
    400,
  );
});

check("the document shares components across libraries", async () => {
  const { status, body } = await call("/_openapi.json");
  deepStrictEqual([status, openAPIErrors(body)], [200, []]);
  const { document, diagnostics } = await generateOpenAPIDocument(getRouteEntries(app), openapi);
  deepStrictEqual(body, JSON.parse(JSON.stringify(document)));
  deepStrictEqual(Object.keys(body.components.schemas), [
    "Category",
    "HTTPError",
    "InternalServerError",
    "Money",
    "Product",
    "Review",
    "Sku",
    "StockLevel",
    "ValidationError",
  ]);
  const refs = (path: string, method: string) => [
    ...new Set(JSON.stringify(body.paths[path][method]).match(/(?<=schemas\/)(Sku|Money)/g)),
  ];
  deepStrictEqual(
    [
      refs("/products/{sku}", "get"),
      refs("/products/{sku}/price", "put"),
      refs("/products/{sku}/reviews", "post"),
      refs("/quotes", "post"),
    ],
    [["Sku"], ["Sku", "Money"], ["Sku"], ["Sku", "Money"]],
  );
  deepStrictEqual(body.components.schemas.Money, {
    type: "object",
    properties: {
      amount: { type: "integer", minimum: 0 },
      currency: { type: "string", pattern: "^[A-Z]{3}$" },
    },
    required: ["amount", "currency"],
    additionalProperties: false,
  });
  deepStrictEqual(body.paths["/products"].get.parameters[0].schema, {
    type: "string",
    pattern: "^\\d+$",
    default: "1",
  });
  deepStrictEqual(
    diagnostics.map(({ code, severity, pointer }) => [code, severity, pointer]),
    [
      [
        "component-conflict",
        "error",
        "/paths/~1products~1{sku}~1price-history/get/responses/200/content/application~1json/schema",
      ],
    ],
  );
});

let failed = 0;
for (const [name, run] of checks) {
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}\n     ${error instanceof Error ? error.message : String(error)}`);
  }
}
process.exit(failed > 0 ? 1 : 0);
