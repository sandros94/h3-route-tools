import { strict as assert } from "node:assert";

import { createEndpointFetch } from "h3-route-tools/fetch";

import type { Routes } from "./routes.ts";

const baseURL = process.env.BASE_URL ?? "http://localhost:3000";
const $fetch = createEndpointFetch<Routes>({ baseURL, retry: 0 });

const projects = await $fetch("/api/projects");
assert.deepEqual(
  projects.map((p) => p.id),
  ["web", "api"],
);

const created = await $fetch("/api/projects/:projectId/issues", {
  method: "POST",
  routerParams: { projectId: "web" },
  body: { title: "Served by nitro" },
});
assert.equal(created.title, "Served by nitro");
assert.ok((await $fetch("/api/projects/web/issues")).some((i) => i.number === created.number));

const invalid = await $fetch.raw("/api/projects/:projectId/issues", {
  method: "POST",
  routerParams: { projectId: "web" },
  body: { title: "" },
  ignoreResponseError: true,
});
assert.equal(invalid.status, 400);

assert.equal((await $fetch.raw("/api/admin/stats", { ignoreResponseError: true })).status, 401);
const stats = await $fetch("/api/admin/stats", { headers: { authorization: "Bearer admin" } });
assert.ok(stats.every((s) => typeof s.issues === "number"));

const wrongMethod = await fetch(`${baseURL}/api/projects`, { method: "DELETE" });
assert.equal(wrongMethod.status, 405);
assert.equal(wrongMethod.headers.get("allow"), "GET, HEAD");
assert.equal((await fetch(`${baseURL}/api/nope`)).status, 404);

console.log("nitro-subapps: ok");
