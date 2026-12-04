import { join } from "pathe";
import { describe, expect, it } from "vitest";

import { getDocumentHandlers } from "../../src/nitro/openapi.ts";
import { getServedRoutes } from "../../src/nitro/routes.ts";
import { conflictingHandlers } from "../fixtures/conflicting-handlers/index.ts";
import { shadowingHandlers } from "../fixtures/shadowing-handlers/index.ts";
import { createFixture, fixtureDir } from "./harness.ts";

const handler = shadowingHandlers[0]!.handler;
const renderer = conflictingHandlers[0]!.handler;
const notesHandler = join(fixtureDir, "server/routes/notes/index.get.ts");

describe("getServedRoutes", () => {
  describe("in dev", async () => {
    const nitro = await createFixture({
      dev: true,
      handlers: [
        { route: "notes", handler },
        { route: "/dev", handler, env: "dev" },
      ],
      renderer: { handler: renderer },
    });

    it("reads the synced route table as nitro registers it, leaving out internals, the renderer, virtual and excluded handlers", () => {
      const routes = getServedRoutes(nitro, { exclude: [getDocumentHandlers().jit] });
      const leftOut = ["/_nitro/tasks/**", "/api/**", "/_openapi.json", "/**"];

      expect(routes.slice(0, 2)).toEqual([
        { route: "/notes", method: "", handler },
        { route: "/dev", method: "", handler },
      ]);
      expect(routes).toContainEqual({ route: "/notes", method: "GET", handler: notesHandler });
      expect(nitro.routing.routes.routes.map(({ route }) => route)).toEqual(
        expect.arrayContaining(leftOut),
      );
      expect(routes.filter(({ route }) => leftOut.includes(route))).toEqual([]);
    });
  });

  describe("in nitro's prerenderer", async () => {
    const nitro = await createFixture({
      preset: "nitro-prerender",
      handlers: [
        { route: "/seed", handler, env: "prerender" },
        { route: "/both", handler, env: ["dev", "prerender"] },
      ],
    });

    it("leaves out the handlers served only while prerendering, keeping one served in another environment too", () => {
      const routes = getServedRoutes(nitro, { exclude: [getDocumentHandlers().prerender] });

      expect(nitro.routing.routes.routes.map(({ route }) => route)).toContain("/seed");
      expect(routes.slice(0, 2)).toEqual([
        { route: "/both", method: "", handler },
        { route: "/any", method: "GET", handler: join(fixtureDir, "server/routes/any.get.ts") },
      ]);
      expect(routes.map(({ route }) => route)).not.toContain("/seed");
    });
  });
});
