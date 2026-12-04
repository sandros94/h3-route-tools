import type { Nuxt } from "@nuxt/schema";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { createFileNamer, toPosition } from "../../../src/nuxt/schemas/link.ts";

describe("toPosition", () => {
  it("gives the 1-based line and column of an offset", () => {
    expect(toPosition("a\nbc", 0)).toEqual({ line: 1, column: 1 });
    expect(toPosition("a\nbc", 3)).toEqual({ line: 2, column: 2 });
  });
});

describe("createFileNamer", () => {
  it("names a file by its alias, with its position when given, as Nuxt does", () => {
    vi.stubEnv("FORCE_HYPERLINK", "0");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const nuxt = {
      options: { rootDir: "/app", alias: { "~~": "/app", "~": "/app/app", "@": "/app/app" } },
    } as unknown as Nuxt;

    const name = createFileNamer(nuxt);

    expect(name("/app/server/api/notes.post.ts", { line: 3, column: 5 })).toBe(
      "~~/server/api/notes.post.ts:3:5",
    );
    expect(name("/app/app/pages/index.vue")).toBe("~/pages/index.vue");
  });
});
