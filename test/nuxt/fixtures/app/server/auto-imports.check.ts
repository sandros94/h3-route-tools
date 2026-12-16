import type * as routeTools from "h3-route-tools";
import { expectTypeOf } from "vitest";

expectTypeOf(defineEndpoint).toEqualTypeOf<typeof routeTools.defineEndpoint>();
expectTypeOf(defineEndpoints).toEqualTypeOf<typeof routeTools.defineEndpoints>();
expectTypeOf(getEndpointInput).toEqualTypeOf<typeof routeTools.getEndpointInput>();
expectTypeOf(getValidationFailure).toEqualTypeOf<typeof routeTools.getValidationFailure>();
