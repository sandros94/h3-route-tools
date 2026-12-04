/*
 * A command line client of the bookmarks API, typed by the routes of the app.
 *
 *   node cli.ts list [--tag <tag>]... [--q <text>] [--limit <n>]
 *   node cli.ts add <url> [--title <title>] [--tag <tag>]...
 *   node cli.ts edit <id> [--title <title>] [--tag <tag>]...
 *   node cli.ts remove <id>
 *
 * It talks to `BOOKMARKS_URL`, `http://localhost:8787` (`wrangler dev`) by default.
 */
import { parseArgs } from "node:util";

import type { ValidationErrorWire } from "h3-route-tools";
import { createEndpointFetch } from "h3-route-tools/fetch";
import { FetchError } from "ofetch";

import type { AppRoutes, Bookmark } from "./src/app.ts";

const $fetch = createEndpointFetch<AppRoutes>({
  baseURL: process.env.BOOKMARKS_URL ?? "http://localhost:8787",
});

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: {
    tag: { type: "string", multiple: true },
    title: { type: "string" },
    q: { type: "string" },
    limit: { type: "string" },
  },
});
const [command, operand] = positionals;

try {
  switch (command) {
    case "list": {
      // A single tag goes as a string, as h3 reads `?tag=a`
      const tags = flags.tag ?? [];
      const query = { tag: tags.length > 1 ? tags : tags[0], q: flags.q, limit: flags.limit };
      for (const bookmark of await $fetch("/bookmarks", { query })) print(bookmark);
      break;
    }
    case "add": {
      if (!operand) throw new Error("add needs a URL");

      print(
        await $fetch("/bookmarks", {
          method: "POST",
          body: { url: operand, title: flags.title, tags: flags.tag },
        }),
      );
      break;
    }
    case "edit": {
      if (!operand) throw new Error("edit needs an id");

      print(
        await $fetch("/bookmarks/:id", {
          method: "PATCH",
          routerParams: { id: operand },
          body: { title: flags.title, tags: flags.tag },
        }),
      );
      break;
    }
    case "remove": {
      if (!operand) throw new Error("remove needs an id");

      await $fetch("/bookmarks/:id", { method: "DELETE", routerParams: { id: operand } });
      console.log(`removed ${operand}`);
      break;
    }
    default:
      throw new Error("usage: node cli.ts list | add <url> | edit <id> | remove <id>");
  }
} catch (error) {
  if (error instanceof FetchError) {
    const body: Partial<ValidationErrorWire> | undefined = error.data;
    console.error(body?.message ?? error.message);

    for (const { path = [], message } of body?.data?.issues ?? []) {
      const keys = path.map((segment) => (typeof segment === "object" ? segment?.key : segment));
      console.error(`  ${keys.join(".")}: ${message}`);
    }
  } else {
    console.error(error instanceof Error ? error.message : error);
  }

  process.exitCode = 1;
}

function print(bookmark: Bookmark): void {
  const tags = bookmark.tags.length > 0 ? ` [${bookmark.tags.join(", ")}]` : "";
  console.log(`${bookmark.id}\t${bookmark.title || bookmark.url}${tags}\n\t${bookmark.url}`);
}
