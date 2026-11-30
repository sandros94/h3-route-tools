declare module "#route-tools/openapi-routes" {
  const routes: readonly import("./document.ts").RouteLoader[];
  export default routes;
}

declare module "#route-tools/openapi-config" {
  export const inline: import("./document.ts").InlineConfig;
  export const files: readonly import("../config.ts").OpenAPIConfig[];
}
