import type { Nitro } from "nitro/types";
import { describe, expect, it } from "vitest";

import { documentTarget, fails } from "../src/openapi.ts";

const nitro = (options: { dev?: boolean; builder?: string | false; preset?: string }) =>
  ({ options: { dev: false, builder: "rolldown", preset: "node-server", ...options } }) as Nitro;

describe("documentTarget", () => {
  it("generates on request in dev and with jit", () => {
    expect(documentTarget(nitro({ dev: true }), { mode: "build" })).toBe("jit");
    expect(documentTarget(nitro({}), { mode: "jit" })).toBe("jit");
  });

  it("prerenders in a build with auto and build", () => {
    expect(documentTarget(nitro({}), { mode: "auto" })).toBe("static");
    expect(documentTarget(nitro({ builder: "vite" }), { mode: "build" })).toBe("static");
  });

  it("generates on request with auto when nitro serves the sources without a build", () => {
    expect(documentTarget(nitro({ builder: false, preset: "nitro-serve" }), { mode: "auto" })).toBe(
      "jit",
    );
    expect(() =>
      documentTarget(nitro({ builder: false, preset: "nitro-serve" }), { mode: "build" }),
    ).toThrow("routeTools.openapi.mode is `build`");
  });

  it("answers the prerenderer in its nitro instance", () => {
    expect(
      documentTarget(nitro({ preset: "nitro-prerender", builder: false }), { mode: "auto" }),
    ).toBe("prerender");
  });
});

describe("fails", () => {
  const warning = { code: "method-unresolved", severity: "warning", message: "" } as const;
  const error = { code: "component-conflict", severity: "error", message: "" } as const;
  const failure = { route: "/x", method: "GET", message: "boom" };

  it("fails on errors and load failures, on warnings with warn, never with never", () => {
    expect(fails({ diagnostics: [warning], failures: [] }, { failOn: "error" })).toBe(false);
    expect(fails({ diagnostics: [error], failures: [] }, { failOn: "error" })).toBe(true);
    expect(fails({ diagnostics: [], failures: [failure] }, { failOn: "error" })).toBe(true);
    expect(fails({ diagnostics: [warning], failures: [] }, { failOn: "warn" })).toBe(true);
    expect(fails({ diagnostics: [error], failures: [failure] }, { failOn: "never" })).toBe(false);
  });
});
