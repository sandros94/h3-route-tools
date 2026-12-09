import type { UnhandledErrorWire } from "h3-route-tools";
import type { EndpointErrors } from "h3-route-tools/fetch";
import { expectTypeOf } from "vitest";

// a plain handler file answers no error of its own but the 500 of a throw
expectTypeOf<EndpointErrors<"/f/search", "GET">>().toEqualTypeOf<{ 500: UnhandledErrorWire }>();
