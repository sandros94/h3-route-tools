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

import type { ErrorWire, UnhandledErrorWire } from "h3-route-tools";
import { createEndpointFetch } from "h3-route-tools/fetch";
import type { EndpointFetchResponse } from "h3-route-tools/fetch";

import type { APIError, AppRoutes, Bookmark } from "./src/app.ts";

/** The error responses of the API, each status with the body it answers. */
type ErrorResponse =
  | EndpointFetchResponse<400, ErrorWire>
  | EndpointFetchResponse<404 | 409, APIError>
  | EndpointFetchResponse<415, ErrorWire>
  | EndpointFetchResponse<500, UnhandledErrorWire>;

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
      const response = await $fetch.raw("/bookmarks", {
        query: { tag: flags.tag, q: flags.q, limit: flags.limit },
        ignoreResponseError: true,
      });
      if (response.status !== 200) {
        printError(response);
        break;
      }

      for (const bookmark of response._data ?? []) print(bookmark);
      break;
    }
    case "add": {
      if (!operand) throw new Error("add needs a URL");

      const response = await $fetch.raw("/bookmarks", {
        method: "POST",
        body: { url: operand, title: flags.title, tags: flags.tag },
        ignoreResponseError: true,
      });
      if (response.status !== 201) {
        printError(response);
        break;
      }

      if (response._data) print(response._data);
      break;
    }
    case "edit": {
      if (!operand) throw new Error("edit needs an id");

      const response = await $fetch.raw("/bookmarks/:id", {
        method: "PATCH",
        routerParams: { id: operand },
        body: { title: flags.title, tags: flags.tag },
        ignoreResponseError: true,
      });
      if (response.status !== 200) {
        printError(response);
        break;
      }

      if (response._data) print(response._data);
      break;
    }
    case "remove": {
      if (!operand) throw new Error("remove needs an id");

      const response = await $fetch.raw("/bookmarks/:id", {
        method: "DELETE",
        routerParams: { id: operand },
        ignoreResponseError: true,
      });
      if (response.status !== 204) {
        printError(response);
        break;
      }

      console.log(`removed ${operand}`);
      break;
    }
    default:
      throw new Error("usage: node cli.ts list | add <url> | edit <id> | remove <id>");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

function print(bookmark: Bookmark): void {
  const tags = bookmark.tags.length > 0 ? ` [${bookmark.tags.join(", ")}]` : "";
  console.log(`${bookmark.id}\t${bookmark.title || bookmark.url}${tags}\n\t${bookmark.url}`);
}

/** One issue of a failed validation, as its `400` sends it. */
type ValidationIssue = { message: string; path?: (PropertyKey | { key: PropertyKey })[] };

/** Prints the message of an error response, and each issue of a failed validation. */
function printError(response: ErrorResponse): void {
  console.error(response._data?.message ?? `${response.status} ${response.statusText}`);

  if (response.status === 400) {
    const { issues = [] } = (response._data?.data ?? {}) as { issues?: ValidationIssue[] };
    for (const { path = [], message } of issues) {
      const keys = path.map((segment) => (typeof segment === "object" ? segment?.key : segment));
      console.error(`  ${keys.join(".")}: ${message}`);
    }
  }

  process.exitCode = 1;
}
