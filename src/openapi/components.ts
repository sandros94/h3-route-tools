import { isPlainObject } from "../_internal/object.ts";
import type { JSONSchemaDocument, SchemaDirection } from "./json-schema.ts";
import { isEqual, setOwnProperty } from "./merge.ts";
import { getChild, toPointer, toPointerSegments } from "./pointer.ts";
import type { SchemaObject } from "./types.ts";

const DIRECTION_SUFFIXES = { input: "Input", output: "Output" } as const satisfies Record<
  SchemaDirection,
  string
>;
/** Keywords declaring a plain-name fragment, left out of the copies, whose references are JSON Pointers. */
const ANCHOR_KEYWORDS = new Set(["$anchor", "$dynamicAnchor"]);
/**
 * Keywords holding instance data rather than subschemas.
 *
 * @example
 * DATA_KEYWORDS.has("const"); // true
 */
export const DATA_KEYWORDS = new Set(["const", "enum", "default", "examples", "example"]);
/** Keywords holding subschemas keyed by names, which may collide with keywords. */
const MAP_KEYWORDS = new Set([
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
  "dependentSchemas",
]);

/**
 * A component body found in a schema, with the component names it refers to.
 *
 * @example
 * const claim: ComponentClaim<string> = { name: "User", direction: "input", body: { type: "object" }, refs: new Set(), origin: "/users" };
 */
export interface ComponentClaim<TOrigin> {
  readonly name: string;
  readonly direction: SchemaDirection;
  readonly body: SchemaObject;
  readonly refs: ReadonlySet<string>;
  readonly origin: TOrigin;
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
export interface ComponentCollection<TOrigin> {
  readonly claims: ComponentClaim<TOrigin>[];
  readonly references: ComponentReference[];
}

/**
 * Options of {@link extractComponents}. `at` is the JSON Pointer the schema is placed at, or `undefined` for a schema whose local references are inlined. `root` is the schema its local references resolve from, the schema itself by default.
 *
 * @example
 * const options: ExtractComponentsOptions<string> = { collection, direction: "input", origin: "/users", at: "/paths/~1users/post/requestBody/content/application~1json/schema" };
 */
export interface ExtractComponentsOptions<TOrigin> {
  readonly collection: ComponentCollection<TOrigin>;
  readonly direction: SchemaDirection;
  readonly origin: TOrigin;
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
export interface ComponentConflict<TOrigin> {
  readonly name: string;
  readonly origin: TOrigin;
  readonly first?: TOrigin;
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
export interface ResolvedComponents<TOrigin> {
  readonly schemas: ReadonlyMap<string, SchemaObject>;
  readonly conflicts: readonly ComponentConflict<TOrigin>[];
}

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
 * The prefix of a reference to a schema component.
 *
 * @example
 * const ref = `${COMPONENT_REF_PREFIX}User`; // "#/components/schemas/User"
 */
export const COMPONENT_REF_PREFIX = "#/components/schemas/";

/**
 * Copies a schema, replacing each subschema marked with {@link OPENAPI_REF_KEY} with a reference to its component and claiming the component body in `collection`. Local references (`#`, `#/$defs/...`, or a plain name declared by one `$anchor` or `$dynamicAnchor` of the schema resource) follow their target as a JSON Pointer: to its component when it is marked, else to where the definition is carried, next to the schema or inside the component referring to it. The copies leave `$anchor` and `$dynamicAnchor` out, outside nested `$id` resources, which are kept as written. A local reference resolving to nothing, and every `$dynamicRef`, whose dynamic scope the split into components changes, is left out, its siblings kept, and listed in `dangling`.
 *
 * @example
 * const { schema } = extractComponents(json, { collection, direction: "input", origin, at: "/paths/~1users/post/requestBody/content/application~1json/schema" });
 */
export function extractComponents<TOrigin>(
  schema: SchemaObject,
  { collection, direction, origin, at, root = schema }: ExtractComponentsOptions<TOrigin>,
): ExtractedSchema {
  const markedNodes: [JSONSchemaDocument, string][] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }

    if (!isPlainObject(node) || typeof node.$id === "string") return;
    const name = node[OPENAPI_REF_KEY];
    if (typeof name === "string" && COMPONENT_NAME.test(name)) markedNodes.push([node, name]);

    for (const [keyword, child] of Object.entries(node)) {
      if (DATA_KEYWORDS.has(keyword)) continue;
      if (MAP_KEYWORDS.has(keyword) && isPlainObject(child)) Object.values(child).forEach(visit);
      else visit(child);
    }
  };

  visit(root);

  const marks = new Map<unknown, string>();
  const targets = markedNodes.map(([node]) =>
    typeof node.$ref === "string"
      ? resolveLocalRef(root, { ref: node.$ref })?.chain.at(-1)
      : undefined,
  );

  for (const [index, [node, name]] of markedNodes.entries()) {
    if (!isPlainObject(targets[index])) marks.set(node, name);
  }

  // A key next to a `$ref` names the referenced schema, unless that one names itself.
  for (const [index, [, name]] of markedNodes.entries()) {
    const target = targets[index];
    if (isPlainObject(target) && !marks.has(target)) marks.set(target, name);
  }

  const extraction: Extraction<TOrigin> = {
    collection,
    direction,
    origin,
    root,
    marks,
    claimed: new Set(),
    invalid: new Set(),
    dangling: new Map(),
    unresolved: false,
  };
  const placement: Placement =
    at === undefined
      ? { kind: "inline", resolving: [] }
      : {
          kind: "site",
          at,
          definitions: { names: new Map(), bodies: new Map(), reserved: new Set() },
        };
  const copy = copySchema(schema, { placement, extraction });

  return {
    schema: addDefinitions(copy, placement) as SchemaObject,
    invalid: [...extraction.invalid],
    dangling: [...extraction.dangling.values()],
    unresolved: extraction.unresolved,
  };
}

/**
 * Names the claimed components and completes their references. A name whose first input and first output bodies differ, or refer to a name that does, splits into `<Name>Input` and `<Name>Output`. The first claim of a name wins, and a later different one is a conflict. A `manual` name is never generated, split or in conflict.
 *
 * @example
 * const { schemas, conflicts } = resolveComponents(collection, { manual: Object.keys(base.components?.schemas ?? {}) });
 */
export function resolveComponents<TOrigin>(
  collection: ComponentCollection<TOrigin>,
  { manual }: { manual: readonly string[] },
): ResolvedComponents<TOrigin> {
  const manualNames = new Set(manual);

  const claimsByName = new Map<string, ComponentClaim<TOrigin>[]>();
  for (const claim of collection.claims) {
    const group = claimsByName.get(claim.name);
    if (group) group.push(claim);
    else claimsByName.set(claim.name, [claim]);
  }

  const splitNames = new Set<string>();
  const dependencies = new Map<string, ReadonlySet<string>>();
  for (const [name, group] of claimsByName) {
    const input = group.find((claim) => claim.direction === "input");
    const output = group.find((claim) => claim.direction === "output");
    if (manualNames.has(name) || !input || !output) continue;
    dependencies.set(name, new Set([...input.refs, ...output.refs]));
    if (!isEqual(input.body, { to: output.body })) splitNames.add(name);
  }

  for (let grew = true; grew;) {
    grew = false;

    for (const [name, refs] of dependencies) {
      if (splitNames.has(name) || ![...refs].some((ref) => splitNames.has(ref))) continue;
      splitNames.add(name);
      grew = true;
    }
  }

  const toComponentName = (name: string, direction: SchemaDirection) =>
    splitNames.has(name) ? `${name}${DIRECTION_SUFFIXES[direction]}` : name;

  const winners = new Map<string, ComponentClaim<TOrigin>>();

  const conflicts: ComponentConflict<TOrigin>[] = [];
  const addConflict = (conflict: ComponentConflict<TOrigin>) => {
    if (!conflicts.some((c) => c.name === conflict.name && c.origin === conflict.origin)) {
      conflicts.push(conflict);
    }
  };

  for (const claim of collection.claims) {
    const name = toComponentName(claim.name, claim.direction);
    const toSplit = (splitClaim: ComponentClaim<TOrigin>, role: "origin" | "first") =>
      splitClaim.name === name
        ? {}
        : { split: { name: splitClaim.name, direction: splitClaim.direction, claim: role } };
    const first = winners.get(name);

    if (manualNames.has(name)) {
      if (claim.name !== name) {
        addConflict({ name, origin: claim.origin, ...toSplit(claim, "origin") });
      }
    } else if (!first) winners.set(name, claim);
    else if (!isEqual(first.body, { to: claim.body })) {
      addConflict({
        name,
        origin: claim.origin,
        first: first.origin,
        ...toSplit(claim, "origin"),
        ...toSplit(first, "first"),
      });
    }
  }

  for (const { node, name, direction, suffix } of collection.references) {
    node.$ref = `${COMPONENT_REF_PREFIX}${toComponentName(name, direction)}${suffix}`;
  }

  const schemas = new Map<string, SchemaObject>();
  for (const [name, { body }] of winners) if (!manualNames.has(name)) schemas.set(name, body);

  return { schemas, conflicts };
}

// #region internal

interface CarriedDefinitions {
  readonly names: Map<unknown, string>;
  readonly bodies: Map<string, unknown>;
  /** The names the schema's own `$defs` hold, which a carried definition does not take. */
  readonly reserved: ReadonlySet<string>;
}

type Placement =
  | { readonly kind: "site"; readonly at: string; readonly definitions: CarriedDefinitions }
  | {
      readonly kind: "component";
      readonly name: string;
      readonly definitions: CarriedDefinitions;
      readonly refs: Set<string>;
    }
  | { readonly kind: "inline"; readonly resolving: readonly string[] };

interface Extraction<TOrigin> {
  readonly collection: ComponentCollection<TOrigin>;
  readonly direction: SchemaDirection;
  readonly origin: TOrigin;
  readonly root: unknown;
  readonly marks: ReadonlyMap<unknown, string>;
  readonly claimed: Set<unknown>;
  readonly invalid: Set<string>;
  /** The references left out, by keyword and reference. */
  readonly dangling: Map<string, ExtractedSchema["dangling"][number]>;
  unresolved: boolean;
}

interface WalkOptions<TOrigin> {
  readonly placement: Placement;
  readonly extraction: Extraction<TOrigin>;
}

interface RefLocation {
  /** The root definition the location is in, `undefined` for the root schema. */
  readonly definition: string | undefined;
  /** The path from the definition, or from the root schema. */
  readonly path: readonly string[];
  /** The nodes along `path`, from the definition or the root schema. */
  readonly chain: readonly unknown[];
}

/** Copies a subschema, or with `body` the body of the component the subschema is marked as. */
function copySchema<TOrigin>(
  node: unknown,
  { placement, extraction, body = false }: WalkOptions<TOrigin> & { body?: boolean },
): unknown {
  if (Array.isArray(node)) return node.map((entry) => copySchema(entry, { placement, extraction }));
  if (!isPlainObject(node) || typeof node.$id === "string") return node;
  const markName = body ? undefined : extraction.marks.get(node);

  if (markName !== undefined) {
    claimComponent(node, { name: markName, extraction });
    return referenceComponent(markName, { segments: [], placement, extraction });
  }

  const label = node[OPENAPI_REF_KEY];
  if (typeof label === "string" && !COMPONENT_NAME.test(label)) extraction.invalid.add(label);
  const ref = typeof node.$ref === "string" && node.$ref.startsWith("#") ? node.$ref : undefined;
  const dynamicRef = typeof node.$dynamicRef === "string" ? node.$dynamicRef : undefined;

  if (dynamicRef !== undefined) {
    extraction.dangling.set(`$dynamicRef ${dynamicRef}`, {
      keyword: "$dynamicRef",
      ref: dynamicRef,
    });
  }

  const copy: JSONSchemaDocument = {};

  for (const [key, value] of Object.entries(node)) {
    if (key === OPENAPI_REF_KEY || ANCHOR_KEYWORDS.has(key)) continue;
    if (key === "$ref" && ref !== undefined) continue;
    if (key === "$dynamicRef" && dynamicRef !== undefined) continue;
    if (key === "$defs" && node === extraction.root) continue;
    setOwnProperty(copy, {
      key,
      value: DATA_KEYWORDS.has(key)
        ? value
        : MAP_KEYWORDS.has(key) && isPlainObject(value)
          ? Object.fromEntries(
              Object.entries(value).map(([name, subschema]) => [
                name,
                copySchema(subschema, { placement, extraction }),
              ]),
            )
          : copySchema(value, { placement, extraction }),
    });
  }

  if (ref === undefined) return copy;

  const location = resolveLocalRef(extraction.root, { ref });

  if (!location) {
    extraction.dangling.set(`$ref ${ref}`, { keyword: "$ref", ref });
    return copy;
  }

  const { definition, path, chain } = location;
  const markedIndex = chain.findLastIndex((link) => extraction.marks.has(link));

  if (markedIndex !== -1) {
    const target = chain[markedIndex];
    const name = extraction.marks.get(target)!;
    claimComponent(target, { name, extraction });
    return referenceComponent(name, {
      segments: path.slice(markedIndex),
      placement,
      extraction,
      siblings: copy,
    });
  }

  if (placement.kind === "inline") {
    if (placement.resolving.includes(ref)) {
      extraction.unresolved = true;
      return copy;
    }

    const resolving = [...placement.resolving, ref];
    const resolved = copySchema(chain.at(-1), {
      placement: { kind: "inline", resolving },
      extraction,
    });

    return isPlainObject(resolved) ? { ...resolved, ...copy } : resolved;
  }

  if (placement.kind === "site" && definition === undefined) {
    return { $ref: `#${encodeURI(`${placement.at}${toPointer(path)}`)}`, ...copy };
  }

  const segments =
    definition === undefined
      ? [
          "$defs",
          carryDefinition(chain.at(-1), {
            preferred: path.length > 0 ? path.join(".") : "root",
            placement,
            extraction,
          }),
        ]
      : [
          "$defs",
          carryDefinition(chain[0], { preferred: definition, placement, extraction }),
          ...path,
        ];

  return placement.kind === "site"
    ? { $ref: `#${encodeURI(`${placement.at}${toPointer(segments)}`)}`, ...copy }
    : referenceComponent(placement.name, { segments, placement, extraction, siblings: copy });
}

/**
 * Reads a JSON Pointer fragment, or a plain-name fragment as the subschema of the root's resource declaring it with `$anchor` or `$dynamicAnchor`.
 *
 * @internal
 * @example
 * const target = resolveLocalRef(schema, { ref: "#/$defs/User" })?.chain.at(-1);
 */
export function resolveLocalRef(root: unknown, { ref }: { ref: string }): RefLocation | undefined {
  if (!ref.startsWith("#")) return undefined;

  let fragment: string;
  try {
    fragment = decodeURI(ref.slice(1));
  } catch {
    return undefined;
  }

  // A plain name reads the one subschema of the root's resource declaring it, none for several
  let segments: readonly string[] | undefined = toPointerSegments(fragment);
  if (!segments) {
    const anchored: (readonly string[])[] = [];
    const visit = (node: unknown, at: readonly string[]): void => {
      if (Array.isArray(node)) {
        node.forEach((entry, index) => visit(entry, [...at, String(index)]));
        return;
      }

      if (!isPlainObject(node) || (node !== root && typeof node.$id === "string")) return;
      if ([...ANCHOR_KEYWORDS].some((keyword) => node[keyword] === fragment)) anchored.push(at);

      for (const [key, value] of Object.entries(node)) {
        if (DATA_KEYWORDS.has(key)) continue;

        if (!MAP_KEYWORDS.has(key) || !isPlainObject(value)) {
          visit(value, [...at, key]);
          continue;
        }

        for (const [entry, subschema] of Object.entries(value)) {
          visit(subschema, [...at, key, entry]);
        }
      }
    };

    visit(root, []);
    if (anchored.length !== 1) return undefined;
    segments = anchored[0]!;
  }

  const definitions = isPlainObject(root) && isPlainObject(root.$defs) ? root.$defs : undefined;
  const [first, name, ...rest] = segments;
  const definition =
    first === "$defs" && name !== undefined && definitions && Object.hasOwn(definitions, name)
      ? name
      : undefined;
  const chain: unknown[] = [definition === undefined ? root : definitions?.[definition]];
  const path = definition === undefined ? segments : rest;

  for (const segment of path) {
    const child = getChild(chain.at(-1), { segment });
    if (child === undefined) return undefined;
    chain.push(child);
  }

  return { definition, path, chain };
}

function carryDefinition<TOrigin>(
  node: unknown,
  {
    preferred,
    placement,
    extraction,
  }: {
    preferred: string;
    placement: Exclude<Placement, { kind: "inline" }>;
    extraction: Extraction<TOrigin>;
  },
): string {
  const { names, bodies, reserved } = placement.definitions;
  const known = names.get(node);
  if (known !== undefined) return known;

  let name = preferred;
  for (let n = 2; bodies.has(name) || reserved.has(name); n++) name = `${preferred}_${n}`;
  names.set(node, name);
  // Reserved before the copy, which may carry definitions of its own: they get other names, after this one.
  bodies.set(name, undefined);
  bodies.set(name, copySchema(node, { placement, extraction }));

  return name;
}

function claimComponent<TOrigin>(
  node: unknown,
  { name, extraction }: { name: string; extraction: Extraction<TOrigin> },
): void {
  if (extraction.claimed.has(node)) return;
  extraction.claimed.add(node);

  const ownDefinitions =
    isPlainObject(node) && node !== extraction.root && isPlainObject(node.$defs) ? node.$defs : {};
  const placement: Placement = {
    kind: "component",
    name,
    definitions: {
      names: new Map(),
      bodies: new Map(),
      reserved: new Set(Object.keys(ownDefinitions)),
    },
    refs: new Set(),
  };
  const copy = copySchema(node, { placement, extraction, body: true });
  const body = addDefinitions(copy, placement) as SchemaObject;
  const { direction, origin } = extraction;
  extraction.collection.claims.push({ name, direction, body, refs: placement.refs, origin });
}

function referenceComponent<TOrigin>(
  name: string,
  {
    segments,
    placement,
    extraction,
    siblings = {},
  }: WalkOptions<TOrigin> & { segments: readonly string[]; siblings?: JSONSchemaDocument },
): JSONSchemaDocument {
  const suffix = encodeURI(toPointer(segments));
  const reference = { $ref: `${COMPONENT_REF_PREFIX}${name}${suffix}`, ...siblings };
  extraction.collection.references.push({
    node: reference,
    name,
    direction: extraction.direction,
    suffix,
  });
  if (placement.kind === "component") placement.refs.add(name);
  return reference;
}

function addDefinitions(schema: unknown, placement: Placement): unknown {
  if (placement.kind === "inline" || placement.definitions.bodies.size === 0) return schema;
  if (!isPlainObject(schema)) return schema;

  const definitions = isPlainObject(schema.$defs) ? { ...schema.$defs } : {};

  for (const [name, body] of placement.definitions.bodies) {
    setOwnProperty(definitions, { key: name, value: body });
  }

  setOwnProperty(schema, { key: "$defs", value: definitions });

  return schema;
}

// #endregion
