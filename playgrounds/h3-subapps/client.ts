import { strict as assert } from "node:assert";

import { createEndpointFetch } from "h3-route-tools/fetch";

import { app } from "./app.ts";
import type { Routes } from "./app.ts";

const $fetch = createEndpointFetch<Routes>({
  fetch: process.env.BASE_URL ? undefined : app.request,
  baseURL: process.env.BASE_URL,
  retry: 0,
});

assert.deepEqual(await $fetch("/health"), { ok: true });

const projects = await $fetch("/api/projects");
assert.deepEqual(
  projects.map((p) => p.id),
  ["web", "api"],
);

const web = await $fetch("/api/projects/:projectId", { routerParams: { projectId: "web" } });
assert.equal(web.key, "WEB");

const created = await $fetch("/api/projects/:projectId/issues", {
  method: "POST",
  routerParams: { projectId: "web" },
  body: { title: "Mounted sub-apps" },
});
assert.equal(created.status, "open");

const legacy = await $fetch("/api/v1/projects");
assert.equal(legacy.version, 1);

const denied = await $fetch.raw("/admin/stats", { ignoreResponseError: true });
assert.equal(denied.status, 401);

const asAdmin = { headers: { authorization: "Bearer admin" } };
const closed = await $fetch("/admin/projects/:projectId/issues/:number/status", {
  ...asAdmin,
  method: "PUT",
  routerParams: { projectId: "web", number: created.number },
  body: { status: "closed" },
});
assert.equal(closed.status, "closed");

const stats = await $fetch("/admin/stats", asAdmin);
assert.ok(stats.find((s) => s.project === "web")!.closed >= 1);

const wrongMethod = await app.request("/api/projects", { method: "POST" });
assert.equal(wrongMethod.status, 405);
assert.equal(wrongMethod.headers.get("allow"), "GET, HEAD");

assert.equal((await app.request("/stats")).status, 404);

console.log("h3-subapps: ok");
