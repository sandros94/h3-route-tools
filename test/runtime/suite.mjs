import { createHash } from "node:crypto";

const json = (body) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

function form(tags) {
  const data = new FormData();
  data.append("title", "spec");
  for (const tag of tags) data.append("tags", tag);
  data.append("file", new Blob(["hello upload"], { type: "text/plain" }), "spec.txt");
  return { method: "POST", body: data };
}

const rawIssue = `{ "title" : "caffè ☕",\n  "due": "2026-03-01" }  `;
const rawEvent = `{"type":"payment.succeeded",  "amount": 4200}\n`;

/** Each case: a request against the base URL and the checks its response must pass. */
export const cases = {
  "params/query/headers validated": [
    "/issues/7?limit=5&tag=a&tag=b",
    { headers: { "X-Tenant": "acme" } },
    async (res, eq) => {
      eq(res.status, 200);
      eq(await res.json(), {
        params: { id: 7 },
        query: { limit: 5, tag: ["a", "b"] },
        headers: { "x-tenant": "acme" },
        raw: { id: "7" },
      });
    },
  ],
  "invalid query is a 400 like h3": [
    "/issues/7?limit=99",
    { headers: { "x-tenant": "acme" } },
    async (res, eq) => {
      eq(res.status, 400);
      const body = await res.json();
      eq(
        [body.statusText, body.data.message, Array.isArray(body.data.issues), "stack" in body],
        ["Validation failed", "Validation failed", true, false],
      );
    },
  ],
  "HEAD runs GET without body": [
    "/issues/7",
    { method: "HEAD", headers: { "x-tenant": "acme" } },
    async (res, eq) => {
      eq([res.status, await res.text()], [200, ""]);
    },
  ],
  "json OUTPUT, raw text, readBody untransformed": [
    "/issues",
    json(rawIssue),
    async (res, eq) => {
      eq(await res.json(), {
        dueIsDate: true,
        text: rawIssue,
        readBody: { title: "caffè ☕", due: "2026-03-01" },
        again: "caffè ☕",
        request: true,
        method: "POST",
      });
    },
  ],
  "invalid body is a 400": ["/issues", json({ title: "" }), async (res, eq) => eq(res.status, 400)],
  "undeclared media type is a 415": [
    "/issues",
    { method: "POST", headers: { "content-type": "text/plain" }, body: "x" },
    async (res, eq) => eq(res.status, 415),
  ],
  "body without content-type is a 415": [
    "/issues",
    { method: "POST", body: new TextEncoder().encode("{}") },
    async (res, eq) => eq(res.status, 415),
  ],
  "undeclared method is a 405 with Allow": [
    "/issues",
    { method: "DELETE" },
    async (res, eq) => eq([res.status, res.headers.get("allow")], [405, "POST"]),
  ],
  "multipart validated, FormData returned": [
    "/uploads",
    form(["x", "y"]),
    async (res, eq) => {
      eq(await res.json(), { tags: ["x", "y"], name: "spec.txt", content: "hello upload" });
    },
  ],
  "multipart repeated keys gate": ["/uploads", form(["x"]), async (res, eq) => eq(res.status, 400)],
  "urlencoded repeated keys": [
    "/search",
    { method: "POST", body: new URLSearchParams("tag=a&tag=b") },
    async (res, eq) => eq(await res.json(), { tag: ["a", "b"] }),
  ],
  "webhook text is byte-identical": [
    "/webhook",
    json(rawEvent),
    async (res, eq) => {
      eq(await res.json(), {
        hash: createHash("sha256").update(rawEvent).digest("hex"),
        event: { type: "payment.succeeded", amount: 4200 },
      });
    },
  ],
  "clone is validated like the request": [
    "/clone",
    json(rawIssue),
    async (res, eq) => eq(await res.json(), { dueIsDate: true, text: rawIssue }),
  ],
  "invalid body read from a clone is a 400": [
    "/clone",
    json({ title: "" }),
    async (res, eq) => eq(res.status, 400),
  ],
  "arrayBuffer is raw and unvalidated": [
    "/raw",
    json("{"),
    async (res, eq) => eq(await res.json(), 1),
  ],
  "bodyLimit middleware still applies": [
    "/limited",
    json({ a: "more than eight bytes" }),
    async (res, eq) => eq(res.status, 413),
  ],
  "stream media types pass through": [
    "/stream",
    {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array(5),
    },
    async (res, eq) => eq(await res.json(), 5),
  ],
  "multi-form runs the embedded endpoint with shared params and its response OUTPUT": [
    "/items/3",
    undefined,
    async (res, eq) => eq(await res.json(), { id: 3, title: "item" }),
  ],
  "multi-form dispatches inline methods": [
    "/items/3",
    { method: "PATCH" },
    async (res, eq) => eq(await res.json(), { patched: 3 }),
  ],
  "multi-form validates the shared params": [
    "/items/x",
    undefined,
    async (res, eq) => eq(res.status, 400),
  ],
  "multi-form undeclared method is a 405 with Allow": [
    "/items/3",
    { method: "DELETE" },
    async (res, eq) => eq([res.status, res.headers.get("allow")], [405, "GET, PATCH, HEAD"]),
  ],
  "invalid response is an opaque 500": [
    "/export",
    undefined,
    async (res, eq) => {
      eq(
        [res.status, await res.json()],
        [500, { status: 500, unhandled: true, message: "HTTPError" }],
      );
    },
  ],
  "streamed status passes through": [
    "/export?ndjson",
    undefined,
    async (res, eq) => {
      eq(
        [res.headers.get("content-type"), await res.text()],
        ["application/x-ndjson", '{"id":99}\n'],
      );
    },
  ],
};

/**
 * Runs every case against a running server and resolves to the failures, keyed by case name.
 *
 * @example
 * const failures = await runSuite("http://127.0.0.1:3000");
 */
export async function runSuite(baseURL) {
  const failures = {};
  for (const [name, [path, init, check]] of Object.entries(cases)) {
    try {
      const res = await fetch(new URL(path, baseURL), init);
      await check(res, (actual, expected) => {
        const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];
        if (a !== e) throw new Error(`expected ${e}, got ${a}`);
      });
    } catch (error) {
      failures[name] = error instanceof Error ? error.message : String(error);
    }
  }
  return failures;
}
