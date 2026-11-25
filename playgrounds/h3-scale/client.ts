import type { HTTPMethod } from "h3";

import type { Routes } from "./generated/app.ts";

type Part = "params" | "query" | "headers" | "body";

type Inputs<Op> = {
  [
    K in Part as K extends keyof Op
      ? unknown extends Op[K]
        ? never
        : K extends "params"
          ? [keyof Op[K]] extends [never]
            ? never
            : K
          : K
      : never
  ]: Op[K & keyof Op];
};

type Results<Op> = Op extends { response: infer R }
  ? { [S in keyof R]: { status: S; data: R[S] } }[keyof R]
  : never;

type Methods<P extends keyof Routes> =
  | Exclude<keyof Routes[P], "*">
  | ("*" extends keyof Routes[P] ? HTTPMethod : never);

type Operation<P extends keyof Routes, M> = M extends keyof Routes[P]
  ? Routes[P][M]
  : Routes[P]["*" & keyof Routes[P]];

/** A minimal client over the route map: the declared inputs in, one result per status out. */
export declare function call<P extends keyof Routes, M extends Methods<P>>(
  path: P,
  method: M,
  input: Inputs<Operation<P, M>>,
): Promise<Results<Operation<P, M>>>;
