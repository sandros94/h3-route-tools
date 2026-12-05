import type { Nuxt } from "@nuxt/schema";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { createFileNamer } from "../../../src/nuxt/schemas/link.ts";

describe("createFileNamer", () => {
  it("names a file by its alias, else by its path, with its position when given, as Nuxt does", () => {
    vi.stubEnv("FORCE_HYPERLINK", "0");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const nuxt = {
      options: {
        rootDir: "/app",
        alias: { "~~": "/app", "@@": "/app", "~": "/app/app", "@": "/app/app" },
      },
    } as unknown as Nuxt;

    const name = createFileNamer(nuxt);

    expect(name("/app/server/api/notes.post.ts", { line: 3, column: 5 })).toBe(
      "~~/server/api/notes.post.ts:3:5",
    );
    expect(name("/app/app/pages/index.vue")).toBe("~/pages/index.vue");
    expect(name("/shared/records/admin.ts", { line: 2, column: 1 })).toBe(
      "/shared/records/admin.ts:2:1",
    );
  });
});
