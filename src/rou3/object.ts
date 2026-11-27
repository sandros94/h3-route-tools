/* @license rou3 v1.0.0, MIT License, Copyright (c) Pooya Parsa <pooya@pi0.io>. Copied verbatim from https://github.com/h3js/rou3/blob/c3bdbf5b8843905f0424395bfe444d89f8bce0b8/src/object.ts */
// @ts-nocheck: checked upstream under rou3's own compiler options
// prettier-ignore
export const NullProtoObj = /* @__PURE__ */ (()=>{const e=function(){};return e.prototype=Object.create(null),Object.freeze(e.prototype),e})() as unknown as { new (): any };
