import {
  type H3Config,
  type H3Plugin,
  type HTTPHandler,
  type HTTPMethod,
  type RouteOptions,
  H3,
} from "h3";

import {
  type AnyMethodValidate,
  type InferMethodResponse,
  type MethodValidate,
  type RouteHandlerInput,
  type ResponseRecord,
  type RouteHandlerOptions,
  type RouteRecord,
  type RoutePlugin,
  type SingleMethodRecord,
  type ValidatedHandlerDef,
  defineRouteHandler,
  defineValidatedHandler,
  mountRouteHandler,
} from "./route-handler.ts";
import type { OnValidationError, SchemaWithJSON } from "./internal/types.ts";
import type { InferRouteTypes, MergePair } from "./routes.ts";
import type { Prettify } from "./internal/types.ts";
import { defineOpenAPI, type OpenAPIPluginOptions } from "./openapi/plugin.ts";

/** Loose {@link ValidatedHandlerDef} for the per-method overloads' runtime signature. */
type AnyValidatedDef = ValidatedHandlerDef<AnyMethodValidate, SchemaWithJSON | undefined>;

/** The 2nd arg of `H3Typed.get`/`.post`/…: an h3 handler (plain) or a validated def (typed). */
type MethodInput = HTTPHandler | AnyValidatedDef;

/** A validated def (object with a `handler` fn) vs an h3 handler / `{ fetch }` / sub-app (which carries `fetch`). */
function isValidatedDef(x: MethodInput): x is AnyValidatedDef {
  return (
    typeof x === "object" &&
    x !== null &&
    "handler" in x &&
    typeof x.handler === "function" &&
    !("fetch" in x)
  );
}

/** {@link H3} config plus an optional `openapi` block that serves the generated document. */
export interface H3TypedConfig extends H3Config {
  openapi?: OpenAPIPluginOptions;
  /**
   * Default validation-error hook for every route added via `.route()`; a route's or method's own
   * `onError` overrides it. Named apart from h3's catch-all `onError` (which it leaves untouched).
   */
  onValidationError?: OnValidationError;
}

/**
 * An {@link H3} app that remembers the routes you add. Build it fluently with `.route(def)` and
 * `.register(plugin)`; `InferRoutes<typeof app>` then gives the full `{ [route]: { [method]: Endpoint } }`
 * map for a typed client.
 *
 * @example
 * const app = new H3Typed({ openapi: { info: { title: "API", version: "1.0.0" } } })
 *   .route({ route: "/users/:id", get: { validate: { response: User }, handler } })
 *   .register(postsPlugin);
 *
 * type Routes = InferRoutes<typeof app>;
 */
export class H3Typed<Routes = {}> extends H3 {
  readonly #onValidationError?: OnValidationError;

  /**
   * Create the app. Accepts every {@link H3} option, plus `openapi` — when set, the OpenAPI document
   * is generated from the app's routes and served (default path `/openapi.json`) — and
   * `onValidationError`, a default validation-error hook for every route added via `.route()`.
   */
  constructor(config: H3TypedConfig = {}) {
    const { openapi, onValidationError, ...h3Config } = config;
    super(h3Config);
    this.#onValidationError = onValidationError;
    if (openapi) this.register(defineOpenAPI(openapi));
  }

  /**
   * Register an h3 plugin and return the app for chaining. A {@link RoutePlugin} (from `defineRoute`)
   * also records its routes in the app's type, so `H3Routes<typeof app>` includes them — the same as
   * adding them with `.route()`. Any other `H3Plugin` behaves as in base h3.
   *
   * @example app.register(defineRoute({ route: "/health", get: { handler: () => "ok" } }))
   */
  override register<P extends RoutePlugin>(
    plugin: P,
  ): H3Typed<Prettify<MergePair<Routes, InferRouteTypes<P>>>>;
  override register(plugin: H3Plugin): this;
  override register(plugin: H3Plugin): this {
    super.register(plugin);
    return this;
  }

  /**
   * Define and mount a route, returning the app for chaining. Pass the route path plus one entry per
   * HTTP method; each `handler`'s `event` is typed from that method's `validate` and the route
   * `params`. Different methods added to the same path (here or via `.register`) compose; a repeated
   * method keeps the first. The route is recorded in the app's type for `InferRoutes<typeof app>`.
   *
   * @example
   * app.route({
   *   route: "/users/:id",
   *   params: z.object({ id: z.coerce.number() }),
   *   get: { validate: { response: User }, handler: (e) => getUser(e.context.params.id) },
   * })
   */
  route<
    R extends string,
    K extends string = never,
    P extends SchemaWithJSON | undefined = undefined,
    Get extends AnyMethodValidate = MethodValidate,
    Put extends AnyMethodValidate = MethodValidate,
    Post extends AnyMethodValidate = MethodValidate,
    Del extends AnyMethodValidate = MethodValidate,
    Options extends AnyMethodValidate = MethodValidate,
    Head extends AnyMethodValidate = MethodValidate,
    Patch extends AnyMethodValidate = MethodValidate,
    Trace extends AnyMethodValidate = MethodValidate,
    Connect extends AnyMethodValidate = MethodValidate,
    Query extends AnyMethodValidate = MethodValidate,
    const RR extends ResponseRecord<
      Get,
      Put,
      Post,
      Del,
      Options,
      Head,
      Patch,
      Trace,
      Connect,
      Query
    > = ResponseRecord<Get, Put, Post, Del, Options, Head, Patch, Trace, Connect, Query>,
  >(
    def: RouteHandlerInput<
      P,
      Get,
      Put,
      Post,
      Del,
      Options,
      Head,
      Patch,
      Trace,
      Connect,
      Query,
      RR
    > & {
      route: R;
    } & Record<K, unknown>,
    options: RouteHandlerOptions = {},
  ): H3Typed<
    Prettify<
      MergePair<
        Routes,
        RouteRecord<R, K, P, Get, Put, Post, Del, Options, Head, Patch, Trace, Connect, Query>
      >
    >
  > {
    const { route, ...rest } = def;
    const handler = defineRouteHandler(
      { ...rest, onValidationError: rest.onValidationError ?? this.#onValidationError },
      options,
    );
    mountRouteHandler(this, route, handler);
    return this;
  }

  /**
   * Register one method. A **function** is plain h3 (returns `this`, untyped). A **validated def**
   * (`{ params?, validate?, handler, … }`) is wrapped via `defineValidatedHandler`, mounted, and its
   * route type recorded for `InferRoutes<typeof app>`.
   *
   * @example
   * app.get("/users/:id", {
   *   params: z.object({ id: z.coerce.number() }),
   *   validate: { response: User },
   *   handler: (e) => getUser(e.context.params.id),
   * })
   */
  override get(route: string, handler: HTTPHandler, opts?: RouteOptions): this;
  override get<
    R extends string,
    P extends SchemaWithJSON | undefined = undefined,
    V extends AnyMethodValidate = MethodValidate,
    const RH extends InferMethodResponse<V> = InferMethodResponse<V>,
  >(
    route: R,
    def: ValidatedHandlerDef<V, P, RH>,
    options?: RouteHandlerOptions,
  ): H3Typed<Prettify<MergePair<Routes, SingleMethodRecord<R, "get", V, P>>>>;
  override get(
    route: string,
    handlerOrDef: MethodInput,
    options?: RouteOptions | RouteHandlerOptions,
  ): this {
    return this.#mount("GET", route, handlerOrDef, options);
  }

  /** Register a POST route — validated def → typed + validated, function → plain h3. See {@link get}. */
  override post(route: string, handler: HTTPHandler, opts?: RouteOptions): this;
  override post<
    R extends string,
    P extends SchemaWithJSON | undefined = undefined,
    V extends AnyMethodValidate = MethodValidate,
    const RH extends InferMethodResponse<V> = InferMethodResponse<V>,
  >(
    route: R,
    def: ValidatedHandlerDef<V, P, RH>,
    options?: RouteHandlerOptions,
  ): H3Typed<Prettify<MergePair<Routes, SingleMethodRecord<R, "post", V, P>>>>;
  override post(
    route: string,
    handlerOrDef: MethodInput,
    options?: RouteOptions | RouteHandlerOptions,
  ): this {
    return this.#mount("POST", route, handlerOrDef, options);
  }

  /** Register a PUT route — validated def → typed + validated, function → plain h3. See {@link get}. */
  override put(route: string, handler: HTTPHandler, opts?: RouteOptions): this;
  override put<
    R extends string,
    P extends SchemaWithJSON | undefined = undefined,
    V extends AnyMethodValidate = MethodValidate,
    const RH extends InferMethodResponse<V> = InferMethodResponse<V>,
  >(
    route: R,
    def: ValidatedHandlerDef<V, P, RH>,
    options?: RouteHandlerOptions,
  ): H3Typed<Prettify<MergePair<Routes, SingleMethodRecord<R, "put", V, P>>>>;
  override put(
    route: string,
    handlerOrDef: MethodInput,
    options?: RouteOptions | RouteHandlerOptions,
  ): this {
    return this.#mount("PUT", route, handlerOrDef, options);
  }

  /** Register a PATCH route — validated def → typed + validated, function → plain h3. See {@link get}. */
  override patch(route: string, handler: HTTPHandler, opts?: RouteOptions): this;
  override patch<
    R extends string,
    P extends SchemaWithJSON | undefined = undefined,
    V extends AnyMethodValidate = MethodValidate,
    const RH extends InferMethodResponse<V> = InferMethodResponse<V>,
  >(
    route: R,
    def: ValidatedHandlerDef<V, P, RH>,
    options?: RouteHandlerOptions,
  ): H3Typed<Prettify<MergePair<Routes, SingleMethodRecord<R, "patch", V, P>>>>;
  override patch(
    route: string,
    handlerOrDef: MethodInput,
    options?: RouteOptions | RouteHandlerOptions,
  ): this {
    return this.#mount("PATCH", route, handlerOrDef, options);
  }

  /** Register a DELETE route — validated def → typed + validated, function → plain h3. See {@link get}. */
  override delete(route: string, handler: HTTPHandler, opts?: RouteOptions): this;
  override delete<
    R extends string,
    P extends SchemaWithJSON | undefined = undefined,
    V extends AnyMethodValidate = MethodValidate,
    const RH extends InferMethodResponse<V> = InferMethodResponse<V>,
  >(
    route: R,
    def: ValidatedHandlerDef<V, P, RH>,
    options?: RouteHandlerOptions,
  ): H3Typed<Prettify<MergePair<Routes, SingleMethodRecord<R, "delete", V, P>>>>;
  override delete(
    route: string,
    handlerOrDef: MethodInput,
    options?: RouteOptions | RouteHandlerOptions,
  ): this {
    return this.#mount("DELETE", route, handlerOrDef, options);
  }

  /** Register a HEAD route — validated def → typed + validated, function → plain h3. See {@link get}. */
  override head(route: string, handler: HTTPHandler, opts?: RouteOptions): this;
  override head<
    R extends string,
    P extends SchemaWithJSON | undefined = undefined,
    V extends AnyMethodValidate = MethodValidate,
    const RH extends InferMethodResponse<V> = InferMethodResponse<V>,
  >(
    route: R,
    def: ValidatedHandlerDef<V, P, RH>,
    options?: RouteHandlerOptions,
  ): H3Typed<Prettify<MergePair<Routes, SingleMethodRecord<R, "head", V, P>>>>;
  override head(
    route: string,
    handlerOrDef: MethodInput,
    options?: RouteOptions | RouteHandlerOptions,
  ): this {
    return this.#mount("HEAD", route, handlerOrDef, options);
  }

  /** Register an OPTIONS route — validated def → typed + validated, function → plain h3. See {@link get}. */
  override options(route: string, handler: HTTPHandler, opts?: RouteOptions): this;
  override options<
    R extends string,
    P extends SchemaWithJSON | undefined = undefined,
    V extends AnyMethodValidate = MethodValidate,
    const RH extends InferMethodResponse<V> = InferMethodResponse<V>,
  >(
    route: R,
    def: ValidatedHandlerDef<V, P, RH>,
    options?: RouteHandlerOptions,
  ): H3Typed<Prettify<MergePair<Routes, SingleMethodRecord<R, "options", V, P>>>>;
  override options(
    route: string,
    handlerOrDef: MethodInput,
    options?: RouteOptions | RouteHandlerOptions,
  ): this {
    return this.#mount("OPTIONS", route, handlerOrDef, options);
  }

  /** Register a QUERY route — validated def → typed + validated, function → plain h3. See {@link get}. */
  override query(route: string, handler: HTTPHandler, opts?: RouteOptions): this;
  override query<
    R extends string,
    P extends SchemaWithJSON | undefined = undefined,
    V extends AnyMethodValidate = MethodValidate,
    const RH extends InferMethodResponse<V> = InferMethodResponse<V>,
  >(
    route: R,
    def: ValidatedHandlerDef<V, P, RH>,
    options?: RouteHandlerOptions,
  ): H3Typed<Prettify<MergePair<Routes, SingleMethodRecord<R, "query", V, P>>>>;
  override query(
    route: string,
    handlerOrDef: MethodInput,
    options?: RouteOptions | RouteHandlerOptions,
  ): this {
    return this.#mount("QUERY", route, handlerOrDef, options);
  }

  #mount(
    method: HTTPMethod,
    route: string,
    handlerOrDef: MethodInput,
    options?: RouteOptions | RouteHandlerOptions,
  ): this {
    if (isValidatedDef(handlerOrDef)) {
      const def = {
        ...handlerOrDef,
        onValidationError: handlerOrDef.onValidationError ?? this.#onValidationError,
      };
      super.on(method, route, defineValidatedHandler(def, options as RouteHandlerOptions));
    } else {
      super.on(method, route, handlerOrDef, options as RouteOptions);
    }
    return this;
  }
}
