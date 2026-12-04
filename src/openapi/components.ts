import { isPlainObject } from "../_internal/object.ts";
import { define, equal } from "./merge.ts";
import { childOf, fromPointer, toPointer } from "./pointer.ts";
import type { SchemaObject } from "./types.ts";

/**
 * The JSON Schema metadata key naming the component a schema is documented as. The schema is documented once under `components.schemas` and referenced wherever it is used. When its input and output differ, it is documented as `<Name>Input` and `<Name>Output`.
 *
 * Set the key with the schema library's metadata API, after any transform. With valibot, set it before `v.transform`, since valibot drops a key set after it from the input. ArkType declares the key through `ArkEnv.meta`, and sury and vine through their JSON Schema type.
 *
 * @example
 * const User = z.object({ id: z.string() }).meta({ [OPENAPI_REF_KEY]: "User" });
 * const Tag = type({ name: "string" }).configure({ openapiRef: "Tag" }); // with `interface ArkEnv { meta(): { openapiRef?: string } }`
 */
export const OPENAPI_REF_KEY = "openapiRef";

/**
 * The component names OpenAPI accepts.
 *
 * @example
 * COMPONENT_NAME.test("User"); // true
 */
export const COMPONENT_NAME = /^[a-zA-Z0-9.\-_]+$/;

/**
 * Which side of the validation a schema documents.
 *
 * @example
 * const direction: SchemaDirection = "output";
 */
export type SchemaDirection = "input" | "output";

/**
 * A component body found in a schema, with the component names it refers to.
 *
 * @example
 * const claim: ComponentClaim<string> = { name: "User", direction: "input", body: { type: "object" }, refs: new Set(), origin: "/users" };
 */
export interface ComponentClaim<O> {
  readonly name: string;
  readonly direction: SchemaDirection;
  readonly body: SchemaObject;
  readonly refs: ReadonlySet<string>;
  readonly origin: O;
}

/**
 * A reference to a component, completed by {@link resolveComponents} once every name is known.
 *
 * @example
 * const reference: ComponentReference = { node: { $ref: "#/components/schemas/User" }, name: "User", direction: "input", suffix: "" };
 */
export interface ComponentReference {
  readonly node: Record<string, unknown>;
  readonly name: string;
  readonly direction: SchemaDirection;
  readonly suffix: string;
}

/**
 * The components claimed and referenced across the schemas of a document.
 *
 * @example
 * const collection: ComponentCollection<string> = { claims: [], references: [] };
 */
export interface ComponentCollection<O> {
  readonly claims: ComponentClaim<O>[];
  readonly references: ComponentReference[];
}

/**
 * Options of {@link extractComponents}. `at` is the JSON Pointer the schema is placed at, or `undefined` for a schema whose local references are inlined. `root` is the schema its local references resolve from, the schema itself by default.
 *
 * @example
 * const options: ExtractComponentsOptions<string> = { collection, direction: "input", origin: "/users", at: "/paths/~1users/post/requestBody/content/application~1json/schema" };
 */
export interface ExtractComponentsOptions<O> {
  readonly collection: ComponentCollection<O>;
  readonly direction: SchemaDirection;
  readonly origin: O;
  readonly at?: string;
  readonly root?: SchemaObject;
}

/**
 * The outcome of {@link extractComponents}. `invalid` lists the names inlined because OpenAPI rejects them, `dangling` the references left out (a `$ref` resolving to nothing, or a `$dynamicRef`), and `unresolved` reports a recursive local reference of an inlined schema, left out too. A reference left out keeps its siblings.
 *
 * @example
 * const { schema, invalid, dangling, unresolved }: ExtractedSchema = extractComponents(json, options);
 */
export interface ExtractedSchema {
  readonly schema: SchemaObject;
  readonly invalid: readonly string[];
  readonly dangling: readonly { readonly keyword: "$ref" | "$dynamicRef"; readonly ref: string }[];
  readonly unresolved: boolean;
}

/**
 * A component name claimed by schemas that differ, the first claim winning, or by a manual schema (`first` unset). `split` names the claim of the two whose name was split into `name`, the conflicting one (`origin`) or the first one.
 *
 * @example
 * const conflict: ComponentConflict<string> = { name: "User", origin: "/b", first: "/a" };
 */
export interface ComponentConflict<O> {
  readonly name: string;
  readonly origin: O;
  readonly first?: O;
  readonly split?: {
    readonly name: string;
    readonly direction: SchemaDirection;
    readonly claim: "origin" | "first";
  };
}

/**
 * The outcome of {@link resolveComponents}: the generated component bodies by name, and the conflicting claims.
 *
 * @example
 * const { schemas, conflicts }: ResolvedComponents<string> = resolveComponents(collection, { manual: [] });
 */
export interface ResolvedComponents<O> {
  readonly schemas: ReadonlyMap<string, SchemaObject>;
  readonly conflicts: readonly ComponentConflict<O>[];
}

const COMPONENTS = "#/components/schemas/";
const SUFFIXES = { input: "Input", output: "Output" } as const satisfies Record<
  SchemaDirection,
  string
>;
/** Keywords declaring a plain-name fragment, left out of the copies, whose references are JSON Pointers. */
const ANCHOR_KEYWORDS = new Set(["$anchor", "$dynamicAnchor"]);
/** Keywords holding instance data rather than subschemas. */
const DATA_KEYWORDS = new Set(["const", "enum", "default", "examples", "example"]);
/** Keywords holding subschemas keyed by names, which may collide with keywords. */
const MAP_KEYWORDS = new Set([
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
  "dependentSchemas",
]);

type Node = Record<string, unknown>;

interface Definitions {
  readonly names: Map<unknown, string>;
  readonly bodies: Map<string, unknown>;
}

type Context =
  | { readonly kind: "site"; readonly at: string; readonly definitions: Definitions }
  | {
      readonly kind: "component";
      readonly name: string;
      readonly definitions: Definitions;
      readonly refs: Set<string>;
    }
  | { readonly kind: "inline"; readonly resolving: readonly string[] };

interface State<O> {
  readonly collection: ComponentCollection<O>;
  readonly direction: SchemaDirection;
  readonly origin: O;
  readonly root: unknown;
  readonly marks: ReadonlyMap<unknown, string>;
  readonly claimed: Set<unknown>;
  readonly invalid: Set<string>;
  /** The references left out, by keyword and reference. */
  readonly dangling: Map<string, ExtractedSchema["dangling"][number]>;
  unresolved: boolean;
}

/**
 * Copies a schema, replacing each subschema marked with {@link OPENAPI_REF_KEY} with a reference to its component and claiming the component body in `collection`. Local references (`#`, `#/$defs/...`, or a plain name declared by one `$anchor` or `$dynamicAnchor` of the schema resource) follow their target as a JSON Pointer: to its component when it is marked, else to where the definition is carried, next to the schema or inside the component referring to it. The copies leave `$anchor` and `$dynamicAnchor` out, outside nested `$id` resources, which are kept as written. A local reference resolving to nothing, and every `$dynamicRef`, whose dynamic scope the split into components changes, is left out, its siblings kept, and listed in `dangling`.
 *
 * @example
 * const { schema } = extractComponents(json, { collection, direction: "input", origin, at: "/paths/~1users/post/requestBody/content/application~1json/schema" });
 */
export function extractComponents<O>(
  schema: SchemaObject,
  { collection, direction, origin, at, root = schema }: ExtractComponentsOptions<O>,
): ExtractedSchema {
  const state: State<O> = {
    collection,
    direction,
    origin,
    root,
    marks: marksOf(root),
    claimed: new Set(),
    invalid: new Set(),
    dangling: new Map(),
    unresolved: false,
  };
  const context: Context =
    at === undefined
      ? { kind: "inline", resolving: [] }
      : { kind: "site", at, definitions: { names: new Map(), bodies: new Map() } };
  return {
    schema: withDefinitions(emit(schema, { context, state }), context) as SchemaObject,
    invalid: [...state.invalid],
    dangling: [...state.dangling.values()],
    unresolved: state.unresolved,
  };
}

/**
 * Names the claimed components and completes their references. A name whose first input and first output bodies differ, or refer to a name that does, splits into `<Name>Input` and `<Name>Output`. The first claim of a name wins, and a later different one is a conflict. A `manual` name is never generated, split or in conflict.
 *
 * @example
 * const { schemas, conflicts } = resolveComponents(collection, { manual: Object.keys(base.components?.schemas ?? {}) });
 */
export function resolveComponents<O>(
  collection: ComponentCollection<O>,
  { manual }: { manual: readonly string[] },
): ResolvedComponents<O> {
  const manualNames = new Set(manual);
  const groups = new Map<string, ComponentClaim<O>[]>();
  for (const claim of collection.claims) {
    const group = groups.get(claim.name);
    if (group) group.push(claim);
    else groups.set(claim.name, [claim]);
  }
  const split = new Set<string>();
  const dependencies = new Map<string, ReadonlySet<string>>();
  for (const [name, group] of groups) {
    const input = group.find((claim) => claim.direction === "input");
    const output = group.find((claim) => claim.direction === "output");
    if (manualNames.has(name) || !input || !output) continue;
    dependencies.set(name, new Set([...input.refs, ...output.refs]));
    if (!equal(input.body, { to: output.body })) split.add(name);
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, refs] of dependencies) {
      if (split.has(name) || ![...refs].some((ref) => split.has(ref))) continue;
      split.add(name);
      grew = true;
    }
  }
  const keyOf = (name: string, direction: SchemaDirection) =>
    split.has(name) ? `${name}${SUFFIXES[direction]}` : name;

  const winners = new Map<string, ComponentClaim<O>>();
  const conflicts: ComponentConflict<O>[] = [];
  const report = (conflict: ComponentConflict<O>) => {
    if (!conflicts.some((c) => c.name === conflict.name && c.origin === conflict.origin)) {
      conflicts.push(conflict);
    }
  };
  for (const claim of collection.claims) {
    const name = keyOf(claim.name, claim.direction);
    const splitOf = (of: ComponentClaim<O>, as: "origin" | "first") =>
      of.name === name ? {} : { split: { name: of.name, direction: of.direction, claim: as } };
    const first = winners.get(name);
    if (manualNames.has(name)) {
      if (claim.name !== name) report({ name, origin: claim.origin, ...splitOf(claim, "origin") });
    } else if (!first) winners.set(name, claim);
    else if (!equal(first.body, { to: claim.body })) {
      report({
        name,
        origin: claim.origin,
        first: first.origin,
        ...splitOf(claim, "origin"),
        ...splitOf(first, "first"),
      });
    }
  }
  for (const { node, name, direction, suffix } of collection.references) {
    node.$ref = `${COMPONENTS}${keyOf(name, direction)}${suffix}`;
  }
  const schemas = new Map<string, SchemaObject>();
  for (const [name, { body }] of winners) if (!manualNames.has(name)) schemas.set(name, body);
  return { schemas, conflicts };
}

function marksOf(root: unknown): Map<unknown, string> {
  const named: [Node, string][] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!isPlainObject(node) || typeof node.$id === "string") return;
    const name = node[OPENAPI_REF_KEY];
    if (typeof name === "string" && COMPONENT_NAME.test(name)) named.push([node, name]);
    for (const [key, value] of Object.entries(node)) {
      if (DATA_KEYWORDS.has(key)) continue;
      if (MAP_KEYWORDS.has(key) && isPlainObject(value)) Object.values(value).forEach(visit);
      else visit(value);
    }
  };
  visit(root);
  const marks = new Map<unknown, string>();
  const targets = named.map(([node]) =>
    typeof node.$ref === "string" ? locate(root, { ref: node.$ref })?.chain.at(-1) : undefined,
  );
  for (const [index, [node, name]] of named.entries()) {
    if (!isPlainObject(targets[index])) marks.set(node, name);
  }
  // A key next to a `$ref` names the referenced schema, unless that one names itself.
  for (const [index, [, name]] of named.entries()) {
    const target = targets[index];
    if (isPlainObject(target) && !marks.has(target)) marks.set(target, name);
  }
  return marks;
}

interface Location {
  /** The root definition the location is in, `undefined` for the root schema. */
  readonly definition: string | undefined;
  /** The path from the definition, or from the root schema. */
  readonly path: readonly string[];
  /** The nodes along `path`, from the definition or the root schema. */
  readonly chain: readonly unknown[];
}

/** Reads a JSON Pointer fragment, or a plain-name fragment as the subschema {@link findAnchor} finds. */
function locate(root: unknown, { ref }: { ref: string }): Location | undefined {
  if (!ref.startsWith("#")) return undefined;
  let fragment: string;
  try {
    fragment = decodeURI(ref.slice(1));
  } catch {
    return undefined;
  }

  const segments = fromPointer(fragment) ?? findAnchor(root, { name: fragment });
  if (!segments) return undefined;
  const definitions = isPlainObject(root) && isPlainObject(root.$defs) ? root.$defs : undefined;
  const [first, name, ...rest] = segments;
  const definition =
    first === "$defs" && name !== undefined && definitions && Object.hasOwn(definitions, name)
      ? name
      : undefined;
  const chain: unknown[] = [definition === undefined ? root : definitions?.[definition]];
  const path = definition === undefined ? segments : rest;
  for (const segment of path) {
    const child = childOf(chain.at(-1), { segment });
    if (child === undefined) return undefined;
    chain.push(child);
  }
  return { definition, path, chain };
}

/** The segments of the one subschema of the root's resource declaring the plain name `name`, `undefined` for none or several. */
function findAnchor(root: unknown, { name }: { name: string }): readonly string[] | undefined {
  const anchored: (readonly string[])[] = [];
  const visit = (node: unknown, at: readonly string[]): void => {
    if (Array.isArray(node)) {
      node.forEach((entry, index) => visit(entry, [...at, String(index)]));
      return;
    }
    if (!isPlainObject(node) || (node !== root && typeof node.$id === "string")) return;
    if ([...ANCHOR_KEYWORDS].some((keyword) => node[keyword] === name)) anchored.push(at);
    for (const [key, value] of Object.entries(node)) {
      if (DATA_KEYWORDS.has(key)) continue;
      if (!MAP_KEYWORDS.has(key) || !isPlainObject(value)) {
        visit(value, [...at, key]);
        continue;
      }
      for (const [entry, subschema] of Object.entries(value)) visit(subschema, [...at, key, entry]);
    }
  };
  visit(root, []);

  return anchored.length === 1 ? anchored[0] : undefined;
}

interface Walk<O> {
  readonly context: Context;
  readonly state: State<O>;
}

/** Copies a subschema, or with `body` the body of the component the subschema is marked as. */
function emit<O>(
  node: unknown,
  { context, state, body = false }: Walk<O> & { body?: boolean },
): unknown {
  if (Array.isArray(node)) return node.map((item) => emit(item, { context, state }));
  if (!isPlainObject(node) || typeof node.$id === "string") return node;
  const name = body ? undefined : state.marks.get(node);
  if (name !== undefined) {
    claim(node, { name, state });
    return reference(name, { segments: [], context, state });
  }
  const label = node[OPENAPI_REF_KEY];
  if (typeof label === "string" && !COMPONENT_NAME.test(label)) state.invalid.add(label);
  const local = typeof node.$ref === "string" && node.$ref.startsWith("#") ? node.$ref : undefined;
  const dynamic = typeof node.$dynamicRef === "string" ? node.$dynamicRef : undefined;
  if (dynamic !== undefined) {
    state.dangling.set(`$dynamicRef ${dynamic}`, { keyword: "$dynamicRef", ref: dynamic });
  }
  const copy: Node = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === OPENAPI_REF_KEY || ANCHOR_KEYWORDS.has(key)) continue;
    if (key === "$ref" && local !== undefined) continue;
    if (key === "$dynamicRef" && dynamic !== undefined) continue;
    if (key === "$defs" && node === state.root) continue;
    define(copy, {
      key,
      value: DATA_KEYWORDS.has(key)
        ? value
        : MAP_KEYWORDS.has(key) && isPlainObject(value)
          ? mapValues(value, { transform: (subschema) => emit(subschema, { context, state }) })
          : emit(value, { context, state }),
    });
  }
  return local === undefined ? copy : follow(local, { siblings: copy, context, state });
}

function follow<O>(
  ref: string,
  { siblings, context, state }: Walk<O> & { siblings: Node },
): unknown {
  const location = locate(state.root, { ref });
  if (!location) {
    state.dangling.set(`$ref ${ref}`, { keyword: "$ref", ref });
    return siblings;
  }
  const { definition, path, chain } = location;
  const marked = chain.findLastIndex((node) => state.marks.has(node));
  if (marked !== -1) {
    const target = chain[marked];
    const name = state.marks.get(target)!;
    claim(target, { name, state });
    return reference(name, { segments: path.slice(marked), context, state, siblings });
  }
  if (context.kind === "inline") {
    if (context.resolving.includes(ref)) {
      state.unresolved = true;
      return siblings;
    }
    const resolving = [...context.resolving, ref];
    const resolved = emit(chain.at(-1), { context: { kind: "inline", resolving }, state });
    return isPlainObject(resolved) ? { ...resolved, ...siblings } : resolved;
  }
  if (context.kind === "site" && definition === undefined) {
    return { $ref: `#${encodeURI(`${context.at}${toPointer(path)}`)}`, ...siblings };
  }
  const segments =
    definition === undefined
      ? [
          "$defs",
          carry(chain.at(-1), {
            preferred: path.length > 0 ? path.join(".") : "root",
            context,
            state,
          }),
        ]
      : ["$defs", carry(chain[0], { preferred: definition, context, state }), ...path];
  return context.kind === "site"
    ? { $ref: `#${encodeURI(`${context.at}${toPointer(segments)}`)}`, ...siblings }
    : reference(context.name, { segments, context, state, siblings });
}

function carry<O>(
  node: unknown,
  {
    preferred,
    context,
    state,
  }: { preferred: string; context: Exclude<Context, { kind: "inline" }>; state: State<O> },
): string {
  const { names, bodies } = context.definitions;
  const known = names.get(node);
  if (known !== undefined) return known;
  let name = preferred;
  for (let n = 2; bodies.has(name); n++) name = `${preferred}_${n}`;
  names.set(node, name);
  bodies.set(name, undefined);
  bodies.set(name, emit(node, { context, state }));
  return name;
}

function claim<O>(node: unknown, { name, state }: { name: string; state: State<O> }): void {
  if (state.claimed.has(node)) return;
  state.claimed.add(node);
  const context: Context = {
    kind: "component",
    name,
    definitions: { names: new Map(), bodies: new Map() },
    refs: new Set(),
  };
  const body = withDefinitions(emit(node, { context, state, body: true }), context) as SchemaObject;
  const { direction, origin } = state;
  state.collection.claims.push({ name, direction, body, refs: context.refs, origin });
}

function reference<O>(
  name: string,
  {
    segments,
    context,
    state,
    siblings = {},
  }: Walk<O> & { segments: readonly string[]; siblings?: Node },
): Node {
  const suffix = encodeURI(toPointer(segments));
  const node = { $ref: `${COMPONENTS}${name}${suffix}`, ...siblings };
  state.collection.references.push({ node, name, direction: state.direction, suffix });
  if (context.kind === "component") context.refs.add(name);
  return node;
}

function withDefinitions(schema: unknown, context: Context): unknown {
  if (context.kind === "inline" || context.definitions.bodies.size === 0) return schema;
  if (!isPlainObject(schema)) return schema;
  const definitions = isPlainObject(schema.$defs) ? { ...schema.$defs } : {};
  for (const [name, body] of context.definitions.bodies)
    define(definitions, { key: name, value: body });
  define(schema, { key: "$defs", value: definitions });
  return schema;
}

function mapValues(map: Node, { transform }: { transform: (value: unknown) => unknown }): Node {
  const mapped: Node = {};
  for (const [key, value] of Object.entries(map)) define(mapped, { key, value: transform(value) });
  return mapped;
}
