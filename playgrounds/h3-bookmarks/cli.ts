/*
 * A command line client of the bookmarks API, typed by the routes of the app.
 *
 *   node cli.ts list [--tag <tag>] [--q <text>] [--limit <n>]
 *   node cli.ts add <url> [--title <title>] [--tag <tag>]...
 *   node cli.ts edit <id> [--title <title>] [--tag <tag>]...
 *   node cli.ts remove <id>
 *
 * It talks to `BOOKMARKS_URL`, `http://localhost:8787` (`wrangler dev`) by default.
 */
import { parseArgs } from "node:util";

import { createEndpointFetch } from "h3-route-tools/fetch";
import { FetchError } from "ofetch";

import type { AppRoutes, Bookmark } from "./src/app.ts";

const api = createEndpointFetch<AppRoutes>({
  baseURL: process.env.BOOKMARKS_URL ?? "http://localhost:8787",
});

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    tag: { type: "string", multiple: true },
    title: { type: "string" },
    q: { type: "string" },
    limit: { type: "string" },
  },
});
const [command, arg] = positionals;

function print(bookmark: Bookmark): void {
  const tags = bookmark.tags.length > 0 ? ` [${bookmark.tags.join(", ")}]` : "";
  console.log(`${bookmark.id}\t${bookmark.title || bookmark.url}${tags}\n\t${bookmark.url}`);
}

try {
  switch (command) {
    case "list": {
      const query = { tag: values.tag?.[0], q: values.q, limit: values.limit };
      for (const bookmark of await api("/bookmarks", { query })) print(bookmark);
      break;
    }
    case "add": {
      if (!arg) throw new Error("add needs a URL");
      print(
        await api("/bookmarks", {
          method: "POST",
          body: { url: arg, title: values.title, tags: values.tag },
        }),
      );
      break;
    }
    case "edit": {
      if (!arg) throw new Error("edit needs an id");
      print(
        await api("/bookmarks/:id", {
          method: "PATCH",
          routerParams: { id: arg },
          body: { title: values.title, tags: values.tag },
        }),
      );
      break;
    }
    case "remove": {
      if (!arg) throw new Error("remove needs an id");
      await api("/bookmarks/:id", { method: "DELETE", routerParams: { id: arg } });
      console.log(`removed ${arg}`);
      break;
    }
    default:
      throw new Error("usage: node cli.ts list | add <url> | edit <id> | remove <id>");
  }
} catch (error) {
  if (error instanceof FetchError) {
    const issues: { path: string[]; message: string }[] = error.data?.data?.issues ?? [];
    console.error(error.data?.message ?? error.message);
    for (const issue of issues) console.error(`  ${issue.path.join(".")}: ${issue.message}`);
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exitCode = 1;
}
