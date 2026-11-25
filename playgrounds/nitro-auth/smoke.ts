import { deepStrictEqual } from "node:assert/strict";

const base = process.env.BASE_URL ?? "http://localhost:3000";

const checks: [name: string, run: () => Promise<void>][] = [];
const check = (name: string, run: () => Promise<void>) => checks.push([name, run]);

const member = { authorization: "Bearer member-token" };
const admin = { authorization: "Bearer admin-token" };

async function call(path: string, init?: RequestInit) {
  const res = await fetch(new URL(path, base), init);
  const text = await res.text();
  const body = text && res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text;
  return { status: res.status, headers: res.headers, body };
}

function json(method: string, body: unknown, headers: Record<string, string> = member) {
  return {
    method,
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

let id = 0;

check("no token is a 401 with a challenge", async () => {
  const { status, headers } = await call("/me");
  deepStrictEqual([status, headers.get("www-authenticate")], [401, 'Bearer realm="notes"']);
});

check("the response OUTPUT drops undeclared keys", async () => {
  const { status, body } = await call("/me", { headers: member });
  deepStrictEqual([status, body], [200, { id: "u1", name: "Ada", role: "member" }]);
});

check("create in a method-specific file", async () => {
  const { status, body } = await call("/notes", json("POST", { title: "groceries" }));
  deepStrictEqual(
    [status, body],
    [201, { id: body.id, ownerId: "u1", title: "groceries", body: "" }],
  );
  id = body.id;
});

check("list in a method-specific file", async () => {
  const { body } = await call("/notes", { headers: member });
  deepStrictEqual(body, [{ id, ownerId: "u1", title: "groceries", body: "" }]);
});

check("multi-form GET runs the embedded endpoint", async () => {
  const { status, body } = await call(`/notes/${id}`, { headers: member });
  deepStrictEqual([status, body.title], [200, "groceries"]);
});

check("a declared 404 is validated too", async () => {
  const { status, body } = await call("/notes/999", { headers: member });
  deepStrictEqual([status, body], [404, { message: "Note not found" }]);
});

check("HEAD runs GET without body", async () => {
  const { status, body } = await call(`/notes/${id}`, { method: "HEAD", headers: member });
  deepStrictEqual([status, body], [200, ""]);
});

check("top-level middleware answers before dispatch: 401 beats 405", async () => {
  deepStrictEqual((await call(`/notes/${id}`, { method: "PUT" })).status, 401);
  deepStrictEqual((await call(`/notes/${id}`, { method: "HEAD" })).status, 401);
});

check("top-level middleware answers before params validation: 401 beats 400", async () => {
  deepStrictEqual((await call("/notes/abc")).status, 401);
});

check("an authenticated undeclared method is a 405 with Allow", async () => {
  const { status, headers } = await call(`/notes/${id}`, { method: "PUT", headers: member });
  deepStrictEqual([status, headers.get("allow")], [405, "GET, PATCH, DELETE, HEAD"]);
});

check("params and body are validated after the middleware", async () => {
  deepStrictEqual((await call("/notes/abc", { headers: member })).status, 400);
  deepStrictEqual((await call(`/notes/${id}`, json("PATCH", { title: "" }))).status, 400);
});

check("multi-form PATCH runs the embedded endpoint", async () => {
  const { status, body } = await call(`/notes/${id}`, json("PATCH", { title: "errands" }));
  deepStrictEqual([status, body.title], [200, "errands"]);
});

check("the embedded endpoint's own middleware runs after dispatch: 403", async () => {
  deepStrictEqual((await call(`/notes/${id}`, { method: "DELETE", headers: member })).status, 403);
});

check("admin delete is a validated 204", async () => {
  const { status, body } = await call(`/notes/${id}`, { method: "DELETE", headers: admin });
  deepStrictEqual([status, body], [204, ""]);
  deepStrictEqual((await call(`/notes/${id}`, { headers: member })).status, 404);
});

check("method-specific files: an unmounted method never reaches the endpoint", async () => {
  const { status } = await call("/notes", { method: "PUT" });
  deepStrictEqual(status, 405);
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
