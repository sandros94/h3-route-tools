import type { UnhandledErrorWire, ValidationErrorWire } from "h3-route-tools";
import { createEndpointFetch } from "h3-route-tools/fetch";
import type { EndpointFetch, EndpointRoutes } from "h3-route-tools/fetch";
import { describe, expectTypeOf, it } from "vitest";

type IssueWire = { id: number; title: string; createdAt: string };

const $fetch = createEndpointFetch({ baseURL: "https://api.example.com" });

describe("createEndpointFetch over the route registry", () => {
  it("merges every augmentation of the registry", () => {
    expectTypeOf<keyof EndpointRoutes>().toEqualTypeOf<"/issues/:id" | "/api/health">();
    expectTypeOf($fetch).toEqualTypeOf<EndpointFetch<EndpointRoutes>>();
  });

  it(
    "types paths, params, bodies and responses of every layer without a type argument",
    typecheck(async () => {
      expectTypeOf(
        await $fetch("/issues/:id", { routerParams: { id: 7 } }),
      ).toEqualTypeOf<IssueWire>();
      expectTypeOf(await $fetch("/issues/7")).toEqualTypeOf<IssueWire>();
      expectTypeOf(
        await $fetch("/issues/7", { method: "PATCH", body: { title: "Bug" } }),
      ).toEqualTypeOf<IssueWire>();
      expectTypeOf(await $fetch("/issues/7", { ignoreResponseError: true })).toEqualTypeOf<
        IssueWire | { message: string } | ValidationErrorWire | UnhandledErrorWire
      >();
      expectTypeOf(await $fetch("/api/health")).toEqualTypeOf<{ ok: true }>();

      // @ts-expect-error routerParams are required on a pattern
      await $fetch("/issues/:id");
      // @ts-expect-error title is a string
      await $fetch("/issues/7", { method: "PATCH", body: { title: 1 } });
      // @ts-expect-error `/issues/:id` answers GET and PATCH only
      await $fetch("/issues/7", { method: "DELETE" });
      // @ts-expect-error `/api/health` answers GET only
      await $fetch("/api/health", { method: "POST" });
      // @ts-expect-error no registered route matches
      await $fetch("/nope");
    }),
  );

  it(
    "ignores the registry under an explicit type argument",
    typecheck(async () => {
      const external = createEndpointFetch<{
        "/v1/users": {
          GET: {
            params: unknown;
            query: unknown;
            headers: unknown;
            body: unknown;
            response: { 200: { name: string } };
          };
        };
      }>();

      expectTypeOf(await external("/v1/users")).toEqualTypeOf<{ name: string }>();
      // @ts-expect-error the registry is not consulted
      await external("/api/health");
    }),
  );
});

/** Type-checks `body` without running it, since its calls would reach the network. */
function typecheck(body: () => Promise<void>): () => void {
  return () => expectTypeOf(body).toBeFunction();
}
