import { ScopeTracker, isReferenceIdentifier, parseAndWalk, walk } from "oxc-walker";

import { isMediaTypeKey, explainMediaTypeKey } from "../../_internal/media-type.ts";
import { toRecordBase, resolveRecordPath } from "../../_internal/record-path.ts";

/** An input part of an endpoint whose schema the client can validate with. */
export type InputPart = "params" | "query" | "headers" | "body";

/**
 * An import of the endpoint file that an extracted schema needs. `type` is true when only types use it.
 */
export interface SchemaImport {
  readonly source: string;
  readonly imported: string;
  readonly local: string;
  readonly type: boolean;
}

/**
 * One input schema of an operation, `mediaType` set for an entry of a body map literal.
 * Either kept: its `expression`, the top-level declarations it needs (`units`, by start offset), its `imports`, and the names it uses that the file neither imports, declares nor reads with `typeof` (`globals`, each with the offset of its first use), the global object's constants aside.
 * Or `refused`, with the reason and `at`, its offset in the file.
 */
export type SchemaSlot = {
  readonly part: InputPart;
  readonly mediaType?: string;
} & (
  | {
      readonly expression: string;
      readonly units: ReadonlySet<number>;
      readonly imports: readonly SchemaImport[];
      readonly globals: readonly { readonly name: string; readonly at: number }[];
      readonly refused?: undefined;
    }
  | { readonly refused: string; readonly at: number }
);

/**
 * An operation of an endpoint: its full route path, its method and its input schemas.
 * The method is `ALL` for an endpoint answering every method, or with `shared` for the schemas the methods of an endpoint share.
 */
export interface SchemaOperation {
  readonly path: string;
  readonly method: string;
  readonly shared?: true;
  readonly slots: readonly SchemaSlot[];
}

/**
 * An endpoint the extraction could not read, serving `path`, or with `record` a record mounted at `path`, which may serve any path under it.
 * `at` is its offset in the file.
 */
export interface UnreadEndpoint {
  readonly path: string;
  readonly record?: true;
  readonly reason: string;
  readonly at: number;
}

/**
 * What a file's extraction found: its `operations`, the source of each top-level declaration they may keep (`units`, by start offset), and the endpoints and records it could not read (`unread`).
 */
export interface SchemaExtraction {
  readonly operations: readonly SchemaOperation[];
  readonly units: ReadonlyMap<number, string>;
  readonly unread: readonly UnreadEndpoint[];
}

const METHOD_KEYS: Readonly<Record<string, string>> = {
  get: "GET",
  head: "HEAD",
  post: "POST",
  put: "PUT",
  patch: "PATCH",
  delete: "DELETE",
  connect: "CONNECT",
  options: "OPTIONS",
  trace: "TRACE",
  query: "QUERY",
};

const FUNCTION = /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/;
// The nodes writing to an existing binding: assignments, updates and the heads of `for…in` and `for…of`
const WRITES = /^(?:AssignmentExpression|UpdateExpression|ForInStatement|ForOfStatement)$/;

// oxc-walker yields ESTree nodes, read here by their fields
type AnyNode = {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: any;
};

type Binding =
  | { readonly kind: "import"; readonly source: string; readonly imported: string }
  | {
      readonly kind: "unit";
      readonly start: number;
      readonly end: number;
      readonly refused?: string;
    };

interface Reference {
  readonly at: number;
  readonly name: string;
  readonly mode: "value" | "type";
}

// The global object's constants, never undefined (ECMA-262, 19.1)
const CONSTANTS = new Set(["globalThis", "Infinity", "NaN", "undefined"]);

interface Needs {
  readonly units: Set<number>;
  readonly imports: Map<string, SchemaImport>;
  readonly globals: Map<string, number>;
}

/**
 * Reads the input schemas of a file's default export: a `defineEndpoint` endpoint served at `route`, or with `record` a `defineEndpoints` record mounted at `route`.
 * Each schema keeps only the imports and top-level declarations it references. A name the file neither imports nor declares is kept as written.
 * A schema is refused when it, or a declaration it needs, uses a top-level `await`, `import()`, a class, or a binding the file reassigns.
 * An endpoint definition or record it cannot follow to an object literal is unread. A default export that is not a `defineEndpoint` call has no operations.
 *
 * @example
 * const { operations } = extractInputSchemas(code, "/app/server/api/issues.post.ts", { route: "/api/issues" });
 */
export function extractInputSchemas(
  code: string,
  filename: string,
  { route, record = false }: { route: string; record?: boolean },
): SchemaExtraction {
  const scope = new ScopeTracker({ preserveExitedScopes: true });
  const { program } = parseAndWalk(code, filename, { scopeTracker: scope }) as unknown as {
    program: AnyNode;
  };
  scope.freeze();

  // A name may bind several declarations, such as a merged interface or an overloaded function
  const values = new Map<string, Binding[]>();
  const types = new Map<string, Binding[]>();
  const bind = (map: Map<string, Binding[]>, name: string, binding: Binding) =>
    map.set(name, [...(map.get(name) ?? []), binding]);
  const units = new Map<number, string>();
  const declarators = new Map<number, AnyNode>();
  const source = (node: AnyNode) => code.slice(node.start, node.end);
  const unit = (node: AnyNode, text: string, refused?: string): Binding => {
    if (!refused) units.set(node.start, text);
    return { kind: "unit", start: node.start, end: node.end, ...(refused && { refused }) };
  };
  let defaultExport: AnyNode | undefined;
  for (const statement of program.body as AnyNode[]) {
    if (statement.type === "ImportDeclaration") {
      for (const specifier of statement.specifiers as AnyNode[]) {
        const binding: Binding = {
          kind: "import",
          source: statement.source.value,
          imported:
            specifier.type === "ImportDefaultSpecifier"
              ? "default"
              : specifier.type === "ImportNamespaceSpecifier"
                ? "*"
                : (specifier.imported.name ?? specifier.imported.value),
        };
        bind(types, specifier.local.name, binding);
        if (statement.importKind !== "type" && specifier.importKind !== "type") {
          bind(values, specifier.local.name, binding);
        }
      }
      continue;
    }
    if (statement.type === "ExportDefaultDeclaration") {
      defaultExport = statement.declaration;
      continue;
    }
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (!declaration || declaration.declare) continue;
    switch (declaration.type) {
      case "VariableDeclaration":
        for (const item of declaration.declarations as AnyNode[]) {
          const binding = unit(item, `${declaration.kind} ${source(item)};`);
          if (declaration.kind === "const") declarators.set(item.start, item);
          for (const name of patternNames(item.id)) bind(values, name, binding);
        }
        break;
      case "FunctionDeclaration":
      case "TSDeclareFunction":
        bind(values, declaration.id.name, unit(declaration, source(declaration)));
        break;
      case "TSTypeAliasDeclaration":
      case "TSInterfaceDeclaration":
        bind(types, declaration.id.name, unit(declaration, source(declaration)));
        break;
      case "TSEnumDeclaration": {
        const binding = unit(declaration, source(declaration));
        bind(values, declaration.id.name, binding);
        bind(types, declaration.id.name, binding);
        break;
      }
      default: {
        const name = declaration.id?.name ?? declaration.id?.value;
        if (typeof name !== "string") break;
        const what = declaration.type === "ClassDeclaration" ? "a class" : "a declaration";
        const binding = unit(
          declaration,
          "",
          `\`${name}\` is ${what} the extraction cannot follow`,
        );
        bind(values, name, binding);
        bind(types, name, binding);
      }
    }
  }

  // Every reference to a top-level or free name, the awaits outside functions, the dynamic imports and the reassigned top-level names
  const references: Reference[] = [];
  const awaits: number[] = [];
  const dynamicImports: number[] = [];
  const reassigned = new Set<string>();
  // The names the file reads with `typeof`, knowing they may be undefined
  const guarded = new Set<string>();
  const topLevel = (name: string, mode: "value" | "type") => {
    const declaration = scope.getDeclaration(name, { mode });
    return declaration === null || declaration.scope === "";
  };
  let depth = 0;
  let typeQueries = 0;
  walk(program as never, {
    scopeTracker: scope,
    enter(node: AnyNode, parent: AnyNode | null) {
      if (FUNCTION.test(node.type)) depth++;
      if (node.type === "TSTypeQuery") typeQueries++;
      if (node.type === "AwaitExpression" && depth === 0) awaits.push(node.start);
      if (node.type === "ImportExpression" || node.type === "TSImportType") {
        dynamicImports.push(node.start);
      }
      // TODO: revisit this
      if (WRITES.test(node.type) && node.left?.type !== "VariableDeclaration") {
        const target = node.type === "UpdateExpression" ? node.argument : node.left;
        for (const name of patternNames(target)) {
          if (topLevel(name, "value")) reassigned.add(name);
        }
      }
      if (node.type !== "Identifier") return;
      if (typeQueries > 0 && parent?.type === "TSQualifiedName" && parent.left === node) {
        if (topLevel(node.name, "value")) {
          references.push({ at: node.start, name: node.name, mode: "value" });
        }
        return;
      }
      for (const mode of ["value", "type"] as const) {
        if (!isReferenceIdentifier(node as never, parent as never, { mode })) continue;
        if (topLevel(node.name, mode)) references.push({ at: node.start, name: node.name, mode });
      }
      if (
        parent?.type === "UnaryExpression" &&
        parent.operator === "typeof" &&
        topLevel(node.name, "value")
      ) {
        guarded.add(node.name);
      }
    },
    leave(node: AnyNode) {
      if (FUNCTION.test(node.type)) depth--;
      if (node.type === "TSTypeQuery") typeQueries--;
    },
  });

  const inside = (at: number, { start, end }: { start: number; end: number }) =>
    at >= start && at < end;
  const need = (range: { start: number; end: number }, needs: Needs): string | undefined => {
    if (awaits.some((at) => inside(at, range))) return "it awaits at the top level";
    if (dynamicImports.some((at) => inside(at, range))) return "it imports with `import()`";
    for (const { at, name, mode } of references) {
      if (!inside(at, range)) continue;
      // `typeof` of a type-only import reads the import in a type position
      const bindings =
        (mode === "value" ? values : types).get(name) ??
        (mode === "value" ? types.get(name)?.filter(({ kind }) => kind === "import") : undefined);
      if (!bindings?.length) {
        const known = needs.globals.has(name) || guarded.has(name) || CONSTANTS.has(name);
        if (mode === "value" && !known) needs.globals.set(name, at);
        continue;
      }
      for (const binding of bindings) {
        if (binding.kind === "import") {
          const known = needs.imports.get(name);
          needs.imports.set(name, {
            source: binding.source,
            imported: binding.imported,
            local: name,
            type: (mode === "type" || !values.has(name)) && (known?.type ?? true),
          });
          continue;
        }
        if (binding.refused) return binding.refused;
        if (mode === "value" && reassigned.has(name)) {
          return `\`${name}\` is reassigned at the top level`;
        }
        if (needs.units.has(binding.start)) continue;
        needs.units.add(binding.start);
        const refused = need(binding, needs);
        if (refused) return refused;
      }
    }
    return undefined;
  };
  const slotOf = (
    expressions: readonly AnyNode[],
    render: (sources: readonly string[]) => string,
    where: { part: InputPart; mediaType?: string },
  ): SchemaSlot => {
    const needs: Needs = { units: new Set(), imports: new Map(), globals: new Map() };
    for (const expression of expressions) {
      const refused = need(expression, needs);
      if (refused) return { ...where, refused, at: expression.start };
    }
    return {
      ...where,
      expression: render(expressions.map((expression) => `(${source(expression)})`)),
      units: needs.units,
      imports: [...needs.imports.values()],
      globals: [...needs.globals].map(([name, at]) => ({ name, at })),
    };
  };
  const single = (expression: AnyNode, where: { part: InputPart; mediaType?: string }) =>
    slotOf([expression], ([text]) => text!, where);

  const unread: UnreadEndpoint[] = [];
  const operations: SchemaOperation[] = [];
  // The properties of an object literal by key, the last of a repeated key as at runtime
  const entries = (object: AnyNode): Map<string, AnyNode> => {
    const map = new Map<string, AnyNode>();
    for (const item of object.properties as AnyNode[]) {
      if (item.type === "Property" && !item.computed) {
        map.set(String(item.key.name ?? item.key.value), item);
      }
    }
    return map;
  };
  const property = (object: AnyNode, key: string): AnyNode | undefined =>
    entries(object).get(key)?.value;
  // Follows a never-reassigned top-level const to its initializer, else returns the node
  const follow = (node: AnyNode): AnyNode => {
    const value = unwrap(node);
    if (value.type !== "Identifier" || reassigned.has(value.name)) return value;
    const [binding, ...more] = values.get(value.name) ?? [];
    const declarator =
      binding?.kind === "unit" && more.length === 0 ? declarators.get(binding.start) : undefined;
    return declarator?.init && declarator.id.type === "Identifier"
      ? follow(declarator.init)
      : value;
  };
  // An object literal, followed through consts, `undefined` when absent, or why it cannot be read
  const literal = (node: AnyNode | undefined, what: string): AnyNode | string | undefined => {
    if (node === undefined) return undefined;
    const value = follow(node);
    if (value.type !== "ObjectExpression") return `${what} is not an object literal`;
    if ((value.properties as AnyNode[]).some((item) => item.type !== "Property" || item.computed)) {
      return `${what} has a spread or a computed key`;
    }
    return value;
  };

  const bodySlots = (value: AnyNode): SchemaSlot[] => {
    if (follow(value).type !== "ObjectExpression") return [single(value, { part: "body" })];
    const map = literal(value, "`body`");
    if (typeof map !== "object") return [{ part: "body", refused: map!, at: value.start }];
    return [...entries(map)].flatMap(([mediaType, item]): SchemaSlot[] => {
      if (!isMediaTypeKey(mediaType)) {
        const hint = explainMediaTypeKey(mediaType);
        return [
          {
            part: "body",
            refused: `\`body\` has a key that is not a media type${hint ? `: ${hint}` : ""}`,
            at: item.key.start,
          },
        ];
      }
      if (isUndefined(item.value)) return [];
      return [single(item.value, { part: "body", mediaType })];
    });
  };
  // An operation's own query or headers fall back to the shared ones, as the runtime layers them
  const layered = (
    part: "params" | "query" | "headers",
    own: AnyNode | undefined,
    shared: AnyNode | string | undefined,
    sharedAt: number,
  ): SchemaSlot | undefined => {
    if (typeof shared === "string") return { part, refused: shared, at: sharedAt };
    const base = shared && property(shared, part);
    if (own && base) {
      return slotOf([own, base], ([first, second]) => `${first} ?? ${second}`, { part });
    }
    const value = own ?? base;
    return value ? single(value, { part }) : undefined;
  };

  const endpoint = (call: AnyNode, path: string) => {
    const definition = literal(call.arguments[0], "the endpoint definition");
    if (typeof definition !== "object") {
      if (definition)
        unread.push({ path, reason: definition, at: (call.arguments[0] ?? call).start });
      return;
    }
    if (property(definition, "handler")) {
      const methods = methodsOf(property(definition, "method"));
      if (!methods) {
        unread.push({
          path,
          reason: "`method` is not a string literal or a list of them",
          at: (property(definition, "method") ?? definition).start,
        });
        return;
      }
      const validate = literal(property(definition, "validate"), "`validate`");
      const slots: SchemaSlot[] = [];
      if (typeof validate === "string") {
        const at = property(definition, "validate")!.start;
        for (const part of ["params", "query", "headers", "body"] as const) {
          slots.push({ part, refused: validate, at });
        }
      } else if (validate) {
        for (const part of ["params", "query", "headers"] as const) {
          const value = property(validate, part);
          if (value) slots.push(single(value, { part }));
        }
        const body = property(validate, "body");
        if (body) slots.push(...bodySlots(body));
      }
      for (const method of methods) operations.push({ path, method, slots });
      return;
    }
    const shared = literal(property(definition, "validate"), "`validate`");
    const sharedAt = (property(definition, "validate") ?? definition).start;
    // The schemas the methods share, under ALL
    if (typeof shared === "object") {
      const slots = (["params", "query", "headers"] as const).flatMap(
        (part) => layered(part, undefined, shared, sharedAt) ?? [],
      );
      if (slots.length > 0) operations.push({ path, method: "ALL", shared: true, slots });
    }
    for (const [key, item] of entries(definition)) {
      if (!Object.hasOwn(METHOD_KEYS, key)) continue;
      const operation = literal(item.value, `\`${key}\``);
      const own =
        typeof operation === "object"
          ? literal(property(operation, "validate"), `\`${key}.validate\``)
          : operation;
      const ownAt = (
        (typeof operation === "object" && property(operation, "validate")) ||
        item.value
      ).start;
      const slots: SchemaSlot[] = [];
      const params = layered("params", undefined, shared, sharedAt);
      if (params) slots.push(params);
      for (const part of ["query", "headers"] as const) {
        const slot =
          typeof own === "string"
            ? { part, refused: own, at: ownAt }
            : layered(part, own && property(own, part), shared, sharedAt);
        if (slot) slots.push(slot);
      }
      if (typeof own === "string") slots.push({ part: "body", refused: own, at: ownAt });
      else if (own) {
        const body = property(own, "body");
        if (body) slots.push(...bodySlots(body));
      }
      operations.push({ path, method: METHOD_KEYS[key]!, slots });
    }
  };

  // A call of a named function, and the function's name, the imported one for an import
  const callOf = (node: AnyNode): { call: AnyNode; name: string } | undefined => {
    const value = follow(node);
    if (value.type !== "CallExpression" || value.callee.type !== "Identifier") return undefined;
    const [binding, ...more] = values.get(value.callee.name) ?? [];
    const name =
      binding?.kind === "import" && more.length === 0 ? binding.imported : value.callee.name;
    return { call: value, name };
  };

  // A record mounted at `base`, its paths read, else it stands unread for every path under it
  const records = (call: AnyNode, base: string) => {
    const routes = literal(call.arguments[0], "the record");
    if (typeof routes !== "object") {
      if (routes) {
        unread.push({
          path: base || "/",
          record: true,
          reason: routes,
          at: (call.arguments[0] ?? call).start,
        });
      }
      return;
    }
    for (const [key, item] of entries(routes)) {
      const path = resolveRecordPath(base, key);
      const inner = callOf(item.value);
      if (inner?.name === "defineEndpoints") records(inner.call, toRecordBase(path));
      else if (inner?.name === "defineEndpoint") endpoint(inner.call, path);
      else {
        // An endpoint or a record: either way, it may serve the path and any under it
        unread.push({
          path: toRecordBase(path) || "/",
          record: true,
          reason: `\`${key}\` is not a \`defineEndpoint\` or \`defineEndpoints\` call of this file`,
          at: item.value.start,
        });
      }
    }
  };

  const call = defaultExport && callOf(defaultExport);
  if (record) {
    if (call?.name === "defineEndpoints") records(call.call, toRecordBase(route));
    else {
      unread.push({
        path: toRecordBase(route) || "/",
        record: true,
        reason: "the default export is not a `defineEndpoints` call of this file",
        at: defaultExport?.start ?? 0,
      });
    }
  } else if (call?.name === "defineEndpoint") endpoint(call.call, route);
  return { operations, units, unread };
}

function isUndefined(node: AnyNode): boolean {
  const value = unwrap(node);
  return value.type === "Identifier" && value.name === "undefined";
}

function unwrap(node: AnyNode): AnyNode {
  let value = node;
  while (
    /^TS(As|Satisfies|NonNull)Expression$/.test(value.type) ||
    value.type === "ParenthesizedExpression"
  ) {
    value = value.expression;
  }
  return value;
}

function methodsOf(node: AnyNode | undefined): string[] | undefined {
  if (node === undefined) return ["ALL"];
  const value = unwrap(node);
  const items = value.type === "ArrayExpression" ? (value.elements as AnyNode[]) : [value];
  if (!items.every((item) => item?.type === "Literal" && typeof item.value === "string")) {
    return undefined;
  }
  return items.map((item) => (item.value as string).toUpperCase());
}

function patternNames(pattern: AnyNode | null | undefined): string[] {
  if (!pattern) return [];
  switch (pattern.type) {
    case "Identifier":
      return [pattern.name];
    case "ObjectPattern":
      return (pattern.properties as AnyNode[]).flatMap((item) =>
        patternNames(item.type === "RestElement" ? item.argument : item.value),
      );
    case "ArrayPattern":
      return (pattern.elements as AnyNode[]).flatMap(patternNames);
    case "AssignmentPattern":
      return patternNames(pattern.left);
    case "RestElement":
      return patternNames(pattern.argument);
    default:
      return [];
  }
}
