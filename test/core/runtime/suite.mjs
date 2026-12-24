/*
 * The requests of the runtime matrix and the checks their responses must pass, run by
 * `matrix.mjs` against the app of `app.mjs` on each runtime. Not run on its own.
 */
import { deepStrictEqual } from "node:assert";
import { createHash } from "node:crypto";

const rawIssue = `{ "title" : "caffè ☕",\n  "due": "2026-03-01" }  `;
const rawEvent = `{"type":"payment.succeeded",  "amount": 4200}\n`;

/** Each case: a request against the base URL and the checks its response must pass. */
export const cases = {
  "JSON-RPC batch keeps successes, params and result failures separate": [
    "/rpc",
    createJSONInit([
      { jsonrpc: "2.0", method: "lookup", id: 0, params: { id: "007" } },
      { jsonrpc: "2.0", method: "lookup", id: 1, params: {} },
      { jsonrpc: "2.0", method: "lookup", id: 2, params: { id: "11" } },
      { jsonrpc: "2.0", method: "lookup", params: { id: "1" } },
    ]),
    async (response, assertEqual) => {
      assertEqual(response.status, 200);
      assertEqual(await response.json(), [
        { jsonrpc: "2.0", id: 0, result: [7, "Issue"] },
        { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Invalid params" } },
        { jsonrpc: "2.0", id: 2, error: { code: -32603, message: "Internal error" } },
      ]);
    },
  ],
  "a protocol error before streaming keeps its HTTP status": [
    "/rpc/stream",
    createJSONInit({ jsonrpc: "2.0", method: "lookup", id: 0, params: { id: "007" } }),
    async (response, assertEqual) => {
      assertEqual(response.status, 400);
      assertEqual(await response.json(), {
        jsonrpc: "2.0",
        id: 0,
        error: { code: -32020, message: "Missing token" },
      });
    },
  ],
  "a notification opens SSE and the correlated reply closes it": [
    "/rpc/stream",
    createJSONInit({ jsonrpc: "2.0", method: "lookup", id: 0, params: { id: "007", token: 0 } }),
    async (response, assertEqual) => {
      assertEqual(response.headers.get("content-type"), "text/event-stream");
      const frames = (await response.text())
        .trim()
        .split("\n\n")
        .map((line) => JSON.parse(line.slice(6)));
      assertEqual(frames, [
        { jsonrpc: "2.0", method: "progress", params: { token: 0 } },
        { jsonrpc: "2.0", result: 7, id: 0 },
      ]);
    },
  ],
  "params/query/headers validated": [
    "/issues/7?limit=5&tag=a&tag=b",
    { headers: { "X-Tenant": "acme" } },
    async (response, assertEqual) => {
      assertEqual(response.status, 200);
      assertEqual(await response.json(), {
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
    async (response, assertEqual) => {
      assertEqual(response.status, 400);

      const errorBody = await response.json();

      assertEqual(
        [
          errorBody.statusText,
          errorBody.data.message,
          Array.isArray(errorBody.data.issues),
          "stack" in errorBody,
        ],
        ["Validation failed", "Validation failed", true, false],
      );
    },
  ],
  "HEAD runs GET without body": [
    "/issues/7",
    { method: "HEAD", headers: { "x-tenant": "acme" } },
    async (response, assertEqual) => {
      assertEqual([response.status, await response.text()], [200, ""]);
    },
  ],
  "validated JSON is shared with getEndpointInput": [
    "/issues",
    createJSONInit(rawIssue),
    async (response, assertEqual) => {
      assertEqual(await response.json(), {
        dueIsDate: true,
        again: "caffè ☕",
        request: true,
        method: "POST",
      });
    },
  ],
  "invalid body is a 400": [
    "/issues",
    createJSONInit({ title: "" }),
    async (response, assertEqual) => assertEqual(response.status, 400),
  ],
  "undeclared media type is a 415": [
    "/issues",
    { method: "POST", headers: { "content-type": "text/plain" }, body: "x" },
    async (response, assertEqual) => assertEqual(response.status, 415),
  ],
  "body without content-type is a 415": [
    "/issues",
    { method: "POST", body: new TextEncoder().encode("{}") },
    async (response, assertEqual) => assertEqual(response.status, 415),
  ],
  "undeclared method is a 405 with Allow": [
    "/issues",
    { method: "DELETE" },
    async (response, assertEqual) =>
      assertEqual([response.status, response.headers.get("allow")], [405, "POST"]),
  ],
  "multipart validated with repeated fields and a file": [
    "/uploads",
    createFormInit(["x", "y"]),
    async (response, assertEqual) => {
      assertEqual(await response.json(), {
        tags: ["x", "y"],
        name: "spec.txt",
        content: "hello upload",
      });
    },
  ],
  "multipart repeated keys gate": [
    "/uploads",
    createFormInit(["x"]),
    async (response, assertEqual) => assertEqual(response.status, 400),
  ],
  "urlencoded repeated keys": [
    "/search",
    { method: "POST", body: new URLSearchParams("tag=a&tag=b") },
    async (response, assertEqual) => assertEqual(await response.json(), { tag: ["a", "b"] }),
  ],
  "webhook text is byte-identical": [
    "/webhook",
    createJSONInit(rawEvent),
    async (response, assertEqual) => {
      assertEqual(await response.json(), {
        hash: createHash("sha256").update(rawEvent).digest("hex"),
        event: { type: "payment.succeeded", amount: 4200 },
      });
    },
  ],
  "native clone and original both bypass validation": [
    "/clone",
    createJSONInit(rawIssue),
    async (response, assertEqual) =>
      assertEqual(await response.json(), { dueIsDate: false, text: rawIssue }),
  ],
  "native clone reads invalid input": [
    "/clone",
    createJSONInit({ title: "" }),
    async (response, assertEqual) => assertEqual(response.status, 200),
  ],
  "arrayBuffer is raw and unvalidated": [
    "/raw",
    createJSONInit("{"),
    async (response, assertEqual) => assertEqual(await response.json(), 1),
  ],
  "bodyLimit middleware still applies": [
    "/limited",
    createJSONInit({ a: "more than eight bytes" }),
    async (response, assertEqual) => assertEqual(response.status, 413),
  ],
  "stream media types pass through": [
    "/stream",
    {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array(5),
    },
    async (response, assertEqual) => assertEqual(await response.json(), 5),
  ],
  "multi-form runs a method with the shared params and its response OUTPUT": [
    "/items/3",
    undefined,
    async (response, assertEqual) => assertEqual(await response.json(), { id: 3, title: "item" }),
  ],
  "multi-form dispatches inline methods": [
    "/items/3",
    { method: "PATCH" },
    async (response, assertEqual) => assertEqual(await response.json(), { patched: 3 }),
  ],
  "multi-form validates the shared params": [
    "/items/x",
    undefined,
    async (response, assertEqual) => assertEqual(response.status, 400),
  ],
  "multi-form undeclared method is a 405 with Allow": [
    "/items/3",
    { method: "DELETE" },
    async (response, assertEqual) =>
      assertEqual([response.status, response.headers.get("allow")], [405, "GET, PATCH, HEAD"]),
  ],
  "invalid response is an opaque 500": [
    "/export",
    undefined,
    async (response, assertEqual) => {
      assertEqual(
        [response.status, await response.json()],
        [500, { status: 500, unhandled: true, message: "HTTPError" }],
      );
    },
  ],
  "streamed status passes through": [
    "/export?ndjson",
    undefined,
    async (response, assertEqual) => {
      assertEqual(
        [response.headers.get("content-type"), await response.text()],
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
      const response = await fetch(new URL(path, baseURL), init);

      await check(response, deepStrictEqual);
    } catch (error) {
      failures[name] = error instanceof Error ? error.message : String(error);
    }
  }

  return failures;
}

function createJSONInit(body) {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

function createFormInit(tags) {
  const formData = new FormData();
  formData.append("title", "spec");
  for (const tag of tags) formData.append("tags", tag);
  formData.append("file", new Blob(["hello upload"], { type: "text/plain" }), "spec.txt");
  return { method: "POST", body: formData };
}
