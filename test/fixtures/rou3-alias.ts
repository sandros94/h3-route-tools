import * as rou3 from "../../src/rou3/index.ts";

/** The names of the functions called through this module, in call order. */
export const calls: string[] = [];

function recorded<A extends unknown[], R>(name: string, fn: (...args: A) => R): (...args: A) => R {
  return (...args) => {
    calls.push(name);
    return fn(...args);
  };
}

export const absolutePattern = recorded("absolutePattern", rou3.absolutePattern);
export const checkConstraints = recorded("checkConstraints", rou3.checkConstraints);
export const decodeEscapes = recorded("decodeEscapes", rou3.decodeEscapes);
export const dotSegments = recorded("dotSegments", rou3.dotSegments);
export const encodeEscapes = recorded("encodeEscapes", rou3.encodeEscapes);
export const encodeLiteral = recorded("encodeLiteral", rou3.encodeLiteral);
export const expandModifiers = recorded("expandModifiers", rou3.expandModifiers);
export const segmentKey = recorded("segmentKey", rou3.segmentKey);
export const splitRoute = recorded("splitRoute", rou3.splitRoute);
export const starGroups = recorded("starGroups", rou3.starGroups);
export const expandGroupDelimiters = recorded("expandGroupDelimiters", rou3.expandGroupDelimiters);
export const skipGroup = recorded("skipGroup", rou3.skipGroup);
export const routeToRegExp = recorded("routeToRegExp", rou3.routeToRegExp);
export const compareRoutes = recorded("compareRoutes", rou3.compareRoutes);
