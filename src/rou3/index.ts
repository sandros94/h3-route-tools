/* @license rou3 v1.0.0 (https://github.com/h3js/rou3/tree/c3bdbf5b8843905f0424395bfe444d89f8bce0b8)

MIT License

Copyright (c) Pooya Parsa <pooya@pi0.io>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

/**
 * rou3's route parsing code, copied verbatim from rou3 v1.0.0 and exported under rou3's own
 * names, including the helpers rou3 keeps module-private. h3-route-tools reads every route
 * pattern through this subpath: the client fills paths with it and the OpenAPI generator
 * documents routes with it.
 *
 * To parse routes with another rou3, alias this subpath in the bundler, which swaps it
 * library-wide. The target module must export the same names.
 *
 * @example
 * // vite.config.ts
 * export default defineConfig({
 *   resolve: { alias: { "h3-route-tools/rou3": "./rou3-adapter.ts" } },
 * });
 *
 * @module
 */

export type { InferRouteParams } from "./types.ts";
export type { Unnamed } from "./_pattern.ts";
export {
  absolutePattern,
  checkConstraints,
  decodeEscapes,
  dotSegments,
  encodeEscapes,
  encodeLiteral,
  expandModifiers,
  segmentKey,
  splitRoute,
  starGroups,
} from "./_pattern.ts";
export { expandGroupDelimiters } from "./_group-delimiters.ts";
export { skipGroup } from "./operations/add.ts";
export { routeToRegExp } from "./regexp/route-to-regexp.ts";
export { compareRoutes } from "./overlap/overlap.ts";
