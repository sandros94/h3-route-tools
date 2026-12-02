import type { EndpointSchemas } from "h3-route-tools/nuxt/runtime";

/**
 * Returns a route's input schemas by method, to validate a form before sending it. Each method holds the `params`, `query`, `headers` and `body` schemas its endpoint validates, `body` keyed by media type. `json`, `formData` and `text` are the schemas of `body` the endpoint validates a JSON, `FormData` or string body with, absent when it answers that body with `415`. `ALL` holds the schemas every method shares, or those of an endpoint answering every method.
 *
 * Pass the path as a string literal: the call is replaced at build time, and any other use fails the build.
 *
 * @example
 * const { POST } = useEndpointSchemas("/api/issues");
 * const result = await POST.json["~standard"].validate(form);
 */
export function useEndpointSchemas<P extends keyof EndpointSchemas>(path: P): EndpointSchemas[P];
export function useEndpointSchemas(path: string): never {
  throw new TypeError(
    `useEndpointSchemas('${path}'): this call was not rewritten at build time. Call it in a <script> block or a JavaScript or TypeScript module, with \`routeTools.experimental.clientSchemas\` enabled in your \`nuxt.config.ts\`.`,
  );
}
