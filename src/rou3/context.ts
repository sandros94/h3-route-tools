/* @license rou3 v1.0.0, MIT License, Copyright (c) Pooya Parsa <pooya@pi0.io>. Copied verbatim from https://github.com/h3js/rou3/blob/c3bdbf5b8843905f0424395bfe444d89f8bce0b8/src/context.ts */
// @ts-nocheck: checked upstream under rou3's own compiler options
import { NullProtoObj } from "./object.ts";
import type { RouterContext } from "./types.ts";

/**
 * Create a new router. `T` is the type of the route data.
 */
export function createRouter<T = unknown>(): RouterContext<T> {
  const ctx: RouterContext<T> = {
    root: { key: "" },
    static: new NullProtoObj(),
  };
  return ctx;
}
