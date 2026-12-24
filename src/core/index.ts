import type {
  OperationKey as OperationKeyInternal,
  RecordNeeds as RecordNeedsInternal,
  RouteIssues as RouteIssuesInternal,
} from "./routes.ts";

export { getValidationFailure } from "./_internal/validation.ts";
export type { ValidationFailure } from "./_internal/validation.ts";
export { getEndpointDefinition } from "./definition.ts";
export { defineEndpoint, getEndpointInput } from "./endpoint.ts";
export type {
  AnyEndpoint,
  BodyDescriptor,
  BodyParser,
  Endpoint,
  EndpointClientRequest,
  EndpointDefinition,
  EndpointEvent,
  EndpointForm,
  EndpointInput,
  EndpointMethod,
  EndpointRaw,
  EndpointMiddleware,
  EndpointResponse,
  EndpointTypes,
  EndpointValidate,
  EndpointWire,
  HandlerReturn,
  MediaType,
  MediaTypeSchemas,
  MergedValidate,
  MethodEndpointDefinition,
  MethodEndpointDef,
  MethodName,
  MethodValidate,
  MultiEndpointDefinition,
  MultiEndpointDef,
  OpenAPIOperationOverride,
  OperationDefinition,
  OperationMap,
  OperationTypes,
  OperationWire,
  RawMediaTypes,
  ResponseDescriptor,
  SharedValidate,
  SingleEndpointDefinition,
  SingleEndpointDef,
  StatusResponses,
  StatusSchemas,
  ValidatedEvent,
  ValidatedInput,
  ValidatedOutput,
  ValidationErrorHook,
} from "./endpoint.ts";
export { defineEndpoints } from "./routes.ts";
export type {
  EndpointOperation,
  EndpointRecord,
  EndpointRoute,
  EndpointsDefinition,
  EndpointsOptions,
  EndpointsPlugin,
  InferRoutes,
  OpenEndpoints,
  PrefixedRoutes,
  PrefixRoutes,
  RouteMap,
  RouteMethods,
  RouteOperation,
  RouteParams,
  RoutePath,
  RouteResponses,
} from "./routes.ts";
export type {
  ClientChannel,
  ClientInput,
  ErrorWire,
  InvalidBodyErrorWire,
  IssueWire,
  ResponseWire,
  StringQuery,
  TypedFormData,
  TypedSearchParams,
  UnhandledErrorWire,
  ValidationErrorWire,
} from "./wire.ts";

/** @deprecated Internal: import it from `h3-route-tools/internal`. */
export type OperationKey<TOperations, TMethod> = OperationKeyInternal<TOperations, TMethod>;

/** @deprecated Internal: import it from `h3-route-tools/internal`. */
export type RecordNeeds<TRecord, TBase extends string = ""> = RecordNeedsInternal<TRecord, TBase>;

/** @deprecated Internal: import it from `h3-route-tools/internal`. */
export type RouteIssues<TRecord> = RouteIssuesInternal<TRecord>;
