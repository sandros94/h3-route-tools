import { describe, expect, it } from "vitest";

import { defineEndpoint } from "../../src/index.ts";
import { createEndpointFetch } from "../../src/fetch/index.ts";
import { generateOpenAPIDocument } from "../../src/openapi/index.ts";
import { calls } from "../fixtures/rou3-alias.ts";

const issue = defineEndpoint({ method: "GET", handler: () => "issue" });

describe("an alias of h3-route-tools/rou3", () => {
  it("swaps the route parsing of the client", async () => {
    calls.length = 0;
    const requested: string[] = [];
    const client = createEndpointFetch({
      fetch: (input) => {
        const url = input instanceof Request ? input.url : String(input);
        requested.push(new URL(url, "http://localhost").pathname);
        return Promise.resolve(new Response("issue"));
      },
      retry: 0,
    }) as unknown as (path: string, options: object) => Promise<unknown>;
    await client("/issues/:id", { routerParams: { id: "7" } });
    expect(requested).toEqual(["/issues/7"]);
    expect(calls).toContain("routeToRegExp");
    expect(calls).toContain("splitRoute");
  });

  it("swaps the route parsing of the OpenAPI generator", async () => {
    calls.length = 0;
    const { document } = await generateOpenAPIDocument(
      [
        { route: "/issues/:id", method: "GET", handler: issue },
        { route: "/issues/:number", method: "GET", handler: issue },
      ],
      { document: { info: { title: "Tracker", version: "1.0.0" } } },
    );
    expect(Object.keys(document.paths ?? {})).toEqual(["/issues/{id}"]);
    expect(calls).toContain("splitRoute");
    expect(calls).toContain("compareRoutes");
  });
});
