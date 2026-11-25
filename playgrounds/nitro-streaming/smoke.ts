import { deepStrictEqual } from "node:assert/strict";

const base = process.env.BASE_URL ?? "http://localhost:3000";

const checks: [name: string, run: () => Promise<void>][] = [];
const check = (name: string, run: () => Promise<void>) => checks.push([name, run]);

const get = (path: string, init?: RequestInit) => fetch(new URL(path, base), init);

function query(body: unknown): RequestInit {
  return {
    method: "QUERY",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

check("JSON export is the validated OUTPUT", async () => {
  const res = await get("/orders/export");
  const body = await res.json();
  deepStrictEqual(
    [res.status, body.length, body[0]],
    [200, 12, { id: 1, customer: "customer-1", status: "pending", total: 25 }],
  );
});

check("NDJSON export streams through unvalidated", async () => {
  const res = await get("/orders/export?format=ndjson");
  const lines = (await res.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  deepStrictEqual(
    [res.status, res.headers.get("content-type"), lines.length, lines[11]],
    [
      200,
      "application/x-ndjson",
      12,
      { id: 12, customer: "customer-4", status: "shipped", total: 300 },
    ],
  );
});

check("an invalid query is a 400", async () => {
  deepStrictEqual((await get("/orders/export?format=xml")).status, 400);
});

check("SSE progress streams events", async () => {
  const res = await get("/jobs/reindex/progress");
  const text = await res.text();
  const percents = [...text.matchAll(/data: (.+)/g)].map((match) => JSON.parse(match[1]!).percent);
  deepStrictEqual(
    [res.status, res.headers.get("content-type"), percents],
    [200, "text/event-stream", [0, 25, 50, 75, 100]],
  );
});

check("an unknown job is a validated 404", async () => {
  const res = await get("/jobs/nope/progress");
  deepStrictEqual([res.status, await res.json()], [404, { message: "Unknown job nope" }]);
});

check("QUERY search reads a validated JSON body", async () => {
  const res = await get("/orders/search", query({ status: "paid", minTotal: 100 }));
  const body = await res.json();
  deepStrictEqual(
    [res.status, body.map((order: { id: number }) => order.id), "paymentToken" in body[0]],
    [200, [5, 8, 11], false],
  );
});

check("QUERY search refuses an invalid body", async () => {
  deepStrictEqual((await get("/orders/search", query({ limit: 500 }))).status, 400);
});

check("QUERY search refuses another media type", async () => {
  const res = await get("/orders/search", {
    method: "QUERY",
    headers: { "content-type": "text/plain" },
    body: "paid",
  });
  deepStrictEqual(res.status, 415);
});

let failed = 0;
for (const [name, run] of checks) {
  try {
    await run();
    console.log(`ok    ${name}`);
  } catch (error) {
    failed++;
    console.log(
      `FAIL  ${name}\n      ${error instanceof Error ? error.message.split("\n").join("\n      ") : String(error)}`,
    );
  }
}
console.log(`${checks.length - failed}/${checks.length} passed`);
process.exitCode = failed ? 1 : 0;
