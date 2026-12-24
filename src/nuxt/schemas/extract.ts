import { ScopeTracker, isReferenceIdentifier, parseAndWalk, walk } from "oxc-walker";

import { METHOD_BY_KEY } from "../../core/_internal/http-method.ts";
import { explainMediaTypeKey, isMediaTypeKey } from "../../core/_internal/media-type.ts";
import { resolveRecordPath, toRecordBase } from "../../core/_internal/record-path.ts";
import type { ValidationSource } from "../../core/_internal/validation.ts";

const FUNCTION_NODE = /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/;
// The nodes writing to an existing binding: assignments, updates and the heads of `for…in` and `for…of`
const WRITE_NODE = /^(?:AssignmentExpression|UpdateExpression|ForInStatement|ForOfStatement)$/;
// The global object's constants, never undefined (ECMA-262, 19.1)
const GLOBAL_CONSTANTS = new Set(["globalThis", "Infinity", "NaN", "undefined"]);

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
  readonly part: ValidationSource;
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

// oxc-walker yields ESTree nodes, read here by their fields
export type AnyNode = {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: any;
};

/**
 * Reads the input schemas of a file's default export: a `defineEndpoint` endpoint served at `route`, or with `record` a `defineEndpoints` record mounted at `route`.
 * Each schema keeps only the imports and top-level declarations it references. For a body descriptor written inline or bound to a top-level `const`, only `schema` contributes dependencies. A name the file neither imports nor declares is kept as written.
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

  // 1. The top-level bindings, the source of each declaration, and the default export
  // A name may bind several declarations, such as a merged interface or an overloaded function
  const valueBindings = new Map<string, Binding[]>();
  const typeBindings = new Map<string, Binding[]>();
  const addBinding = (bindings: Map<string, Binding[]>, name: string, binding: Binding) =>
    bindings.set(name, [...(bindings.get(name) ?? []), binding]);
  const units = new Map<number, string>();
  const constDeclarators = new Map<number, AnyNode>();
  const getSource = (node: AnyNode) => code.slice(node.start, node.end);

  const addUnit = (node: AnyNode, text: string, refused?: string): Binding => {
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
        addBinding(typeBindings, specifier.local.name, binding);

        if (statement.importKind !== "type" && specifier.importKind !== "type") {
          addBinding(valueBindings, specifier.local.name, binding);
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
        for (const declarator of declaration.declarations as AnyNode[]) {
          const binding = addUnit(declarator, `${declaration.kind} ${getSource(declarator)};`);
          if (declaration.kind === "const") constDeclarators.set(declarator.start, declarator);

          for (const name of getPatternNames(declarator.id)) {
            addBinding(valueBindings, name, binding);
          }
        }

        break;
      case "FunctionDeclaration":
      case "TSDeclareFunction":
        addBinding(
          valueBindings,
          declaration.id.name,
          addUnit(declaration, getSource(declaration)),
        );
        break;
      case "TSTypeAliasDeclaration":
      case "TSInterfaceDeclaration":
        addBinding(typeBindings, declaration.id.name, addUnit(declaration, getSource(declaration)));
        break;
      case "TSEnumDeclaration": {
        const binding = addUnit(declaration, getSource(declaration));
        addBinding(valueBindings, declaration.id.name, binding);
        addBinding(typeBindings, declaration.id.name, binding);
        break;
      }
      default: {
        const name = declaration.id?.name ?? declaration.id?.value;
        if (typeof name !== "string") break;
        const what = declaration.type === "ClassDeclaration" ? "a class" : "a declaration";
        const binding = addUnit(
          declaration,
          "",
          `\`${name}\` is ${what} the extraction cannot follow`,
        );
        addBinding(valueBindings, name, binding);
        addBinding(typeBindings, name, binding);
      }
    }
  }

  // 2. Every reference to a top-level or free name, the awaits outside functions, the dynamic imports and the reassigned top-level names
  const references: Reference[] = [];
  const awaitOffsets: number[] = [];
  const dynamicImportOffsets: number[] = [];
  const reassignedNames = new Set<string>();
  // The names the file reads with `typeof`, knowing they may be undefined
  const guardedNames = new Set<string>();

  const isTopLevel = (name: string, mode: "value" | "type") => {
    const declaration = scope.getDeclaration(name, { mode });
    return declaration === null || declaration.scope === "";
  };

  let functionDepth = 0;
  let typeQueryDepth = 0;
  walk(program as never, {
    scopeTracker: scope,
    enter(node: AnyNode, parent: AnyNode | null) {
      if (FUNCTION_NODE.test(node.type)) functionDepth++;
      if (node.type === "TSTypeQuery") typeQueryDepth++;
      if (node.type === "AwaitExpression" && functionDepth === 0) awaitOffsets.push(node.start);

      if (node.type === "ImportExpression" || node.type === "TSImportType") {
        dynamicImportOffsets.push(node.start);
      }

      // A top-level binding written after its declaration is refused: its copy would only carry the initial value
      if (WRITE_NODE.test(node.type) && node.left?.type !== "VariableDeclaration") {
        const target = node.type === "UpdateExpression" ? node.argument : node.left;

        for (const name of getPatternNames(target)) {
          if (isTopLevel(name, "value")) reassignedNames.add(name);
        }
      }

      if (node.type !== "Identifier") return;

      if (typeQueryDepth > 0 && parent?.type === "TSQualifiedName" && parent.left === node) {
        if (isTopLevel(node.name, "value")) {
          references.push({ at: node.start, name: node.name, mode: "value" });
        }

        return;
      }

      for (const mode of ["value", "type"] as const) {
        if (!isReferenceIdentifier(node as never, parent as never, { mode })) continue;

        if (isTopLevel(node.name, mode)) {
          references.push({ at: node.start, name: node.name, mode });
        }
      }

      if (
        parent?.type === "UnaryExpression" &&
        parent.operator === "typeof" &&
        isTopLevel(node.name, "value")
      ) {
        guardedNames.add(node.name);
      }
    },
    leave(node: AnyNode) {
      if (FUNCTION_NODE.test(node.type)) functionDepth--;
      if (node.type === "TSTypeQuery") typeQueryDepth--;
    },
  });

  // 3. The slot of a schema expression, with what it needs or why it is refused
  const isInside = (at: number, { start, end }: { start: number; end: number }) =>
    at >= start && at < end;

  // Returns why the range cannot be kept, else adds what it needs to `needs`
  const addNeeds = (range: { start: number; end: number }, needs: Needs): string | undefined => {
    if (awaitOffsets.some((at) => isInside(at, range))) return "it awaits at the top level";

    if (dynamicImportOffsets.some((at) => isInside(at, range))) {
      return "it imports with `import()`";
    }

    for (const { at, name, mode } of references) {
      if (!isInside(at, range)) continue;
      // `typeof` of a type-only import reads the import in a type position
      const bindings =
        (mode === "value" ? valueBindings : typeBindings).get(name) ??
        (mode === "value"
          ? typeBindings.get(name)?.filter(({ kind }) => kind === "import")
          : undefined);

      if (!bindings?.length) {
        const isKnown =
          needs.globals.has(name) || guardedNames.has(name) || GLOBAL_CONSTANTS.has(name);
        if (mode === "value" && !isKnown) needs.globals.set(name, at);
        continue;
      }

      for (const binding of bindings) {
        if (binding.kind === "import") {
          const known = needs.imports.get(name);
          needs.imports.set(name, {
            source: binding.source,
            imported: binding.imported,
            local: name,
            type: (mode === "type" || !valueBindings.has(name)) && (known?.type ?? true),
          });
          continue;
        }

        if (binding.refused) return binding.refused;

        if (mode === "value" && reassignedNames.has(name)) {
          return `\`${name}\` is reassigned at the top level`;
        }

        if (needs.units.has(binding.start)) continue;
        needs.units.add(binding.start);
        const refused = addNeeds(binding, needs);
        if (refused) return refused;
      }
    }

    return undefined;
  };

  const toSlot = (
    expressions: readonly AnyNode[],
    renderExpression: (sources: readonly string[]) => string,
    placement: { part: ValidationSource; mediaType?: string },
  ): SchemaSlot => {
    const needs: Needs = { units: new Set(), imports: new Map(), globals: new Map() };

    for (const expression of expressions) {
      const refused = addNeeds(expression, needs);
      if (refused) return { ...placement, refused, at: expression.start };
    }

    return {
      ...placement,
      expression: renderExpression(expressions.map((expression) => `(${getSource(expression)})`)),
      units: needs.units,
      imports: [...needs.imports.values()],
      globals: [...needs.globals].map(([name, at]) => ({ name, at })),
    };
  };

  const toSingleSlot = (
    expression: AnyNode,
    placement: { part: ValidationSource; mediaType?: string },
  ) => toSlot([expression], ([source]) => source!, placement);

  // 4. The operations and the unread endpoints of the default export
  const unread: UnreadEndpoint[] = [];
  const operations: SchemaOperation[] = [];

  // The properties of an object literal by key, the last of a repeated key as at runtime
  const getProperties = (object: AnyNode): Map<string, AnyNode> => {
    const properties = new Map<string, AnyNode>();
    for (const property of object.properties as AnyNode[]) {
      if (property.type === "Property" && !property.computed) {
        properties.set(String(property.key.name ?? property.key.value), property);
      }
    }

    return properties;
  };

  const getPropertyValue = (object: AnyNode, key: string): AnyNode | undefined =>
    getProperties(object).get(key)?.value;

  // Follows a never-reassigned top-level const to its initializer, else returns the node
  const resolveNode = (node: AnyNode): AnyNode => {
    const value = unwrap(node);
    if (value.type !== "Identifier" || reassignedNames.has(value.name)) return value;

    const [binding, ...more] = valueBindings.get(value.name) ?? [];
    const declarator =
      binding?.kind === "unit" && more.length === 0
        ? constDeclarators.get(binding.start)
        : undefined;

    return declarator?.init && declarator.id.type === "Identifier"
      ? resolveNode(declarator.init)
      : value;
  };

  // An object literal, followed through consts, `undefined` when absent, or why it cannot be read
  const resolveObjectLiteral = (
    node: AnyNode | undefined,
    subject: string,
  ): AnyNode | string | undefined => {
    if (node === undefined) return undefined;
    const value = resolveNode(node);
    if (value.type !== "ObjectExpression") return `${subject} is not an object literal`;

    if (
      (value.properties as AnyNode[]).some(
        (property) => property.type !== "Property" || property.computed,
      )
    ) {
      return `${subject} has a spread or a computed key`;
    }

    return value;
  };

  const toBodySlots = (body: AnyNode): SchemaSlot[] => {
    if (resolveNode(body).type !== "ObjectExpression")
      return [toSingleSlot(body, { part: "body" })];
    const mediaTypes = resolveObjectLiteral(body, "`body`");

    if (typeof mediaTypes !== "object") {
      return [{ part: "body", refused: mediaTypes!, at: body.start }];
    }

    return [...getProperties(mediaTypes)].flatMap(([mediaType, property]): SchemaSlot[] => {
      if (!isMediaTypeKey(mediaType)) {
        const hint = explainMediaTypeKey(mediaType);
        return [
          {
            part: "body",
            refused: `\`body\` has a key that is not a media type${hint ? `: ${hint}` : ""}`,
            at: property.key.start,
          },
        ];
      }

      const placement = { part: "body", mediaType } as const;
      if (property.kind !== "init" || property.method) {
        return [
          {
            ...placement,
            refused: "the body entry is not a data property",
            at: property.key.start,
          },
        ];
      }

      const entry = resolveNode(property.value);
      if (entry.type === "Identifier" && entry.name === "undefined") return [];
      if (entry.type !== "ObjectExpression") return [toSingleSlot(property.value, placement)];

      const fields = getProperties(entry);
      if (fields.has("~standard")) return [toSingleSlot(property.value, placement)];

      // Select the schema before following references. The parser can depend on server-only code.
      const descriptor = resolveObjectLiteral(entry, "the body entry");
      if (typeof descriptor === "string") {
        return [{ ...placement, refused: descriptor, at: property.value.start }];
      }

      const schema = fields.get("schema");
      if (schema?.kind !== "init" || schema.method) {
        return [{ ...placement, refused: "`schema` is not a data property", at: entry.start }];
      }

      return [toSingleSlot(schema.value, placement)];
    });
  };

  // An operation's own query or headers fall back to the shared ones, as the runtime layers them
  const toLayeredSlot = (
    part: "params" | "query" | "headers",
    own: AnyNode | undefined,
    shared: AnyNode | string | undefined,
    sharedAt: number,
  ): SchemaSlot | undefined => {
    if (typeof shared === "string") return { part, refused: shared, at: sharedAt };

    const base = shared && getPropertyValue(shared, part);

    if (own && base) {
      return toSlot([own, base], ([first, second]) => `${first} ?? ${second}`, { part });
    }

    const schema = own ?? base;

    return schema ? toSingleSlot(schema, { part }) : undefined;
  };

  const addEndpoint = (call: AnyNode, path: string) => {
    const definition = resolveObjectLiteral(call.arguments[0], "the endpoint definition");

    if (typeof definition !== "object") {
      if (definition)
        unread.push({ path, reason: definition, at: (call.arguments[0] ?? call).start });
      return;
    }

    if (getPropertyValue(definition, "handler")) {
      // `ALL` without a `method`, else the string literals it lists
      const methodNode = getPropertyValue(definition, "method");
      const methodValue = methodNode && unwrap(methodNode);
      const elements =
        methodValue?.type === "ArrayExpression"
          ? (methodValue.elements as AnyNode[])
          : [methodValue];

      if (
        methodNode &&
        !elements.every(
          (element) => element?.type === "Literal" && typeof element.value === "string",
        )
      ) {
        unread.push({
          path,
          reason: "`method` is not a string literal or a list of them",
          at: methodNode.start,
        });
        return;
      }

      const methods = methodNode
        ? elements.map((element) => (element!.value as string).toUpperCase())
        : ["ALL"];

      const validate = resolveObjectLiteral(getPropertyValue(definition, "validate"), "`validate`");

      const slots: SchemaSlot[] = [];
      if (typeof validate === "string") {
        const at = getPropertyValue(definition, "validate")!.start;

        for (const part of ["params", "query", "headers", "body"] as const) {
          slots.push({ part, refused: validate, at });
        }
      } else if (validate) {
        for (const part of ["params", "query", "headers"] as const) {
          const schema = getPropertyValue(validate, part);
          if (schema) slots.push(toSingleSlot(schema, { part }));
        }

        const body = getPropertyValue(validate, "body");
        if (body) slots.push(...toBodySlots(body));
      }

      for (const method of methods) operations.push({ path, method, slots });

      return;
    }

    const shared = resolveObjectLiteral(getPropertyValue(definition, "validate"), "`validate`");
    const sharedAt = (getPropertyValue(definition, "validate") ?? definition).start;

    // The schemas the methods share, under ALL
    if (typeof shared === "object") {
      const slots = (["params", "query", "headers"] as const).flatMap(
        (part) => toLayeredSlot(part, undefined, shared, sharedAt) ?? [],
      );
      if (slots.length > 0) operations.push({ path, method: "ALL", shared: true, slots });
    }

    for (const [key, property] of getProperties(definition)) {
      if (!Object.hasOwn(METHOD_BY_KEY, key)) continue;
      const operation = resolveObjectLiteral(property.value, `\`${key}\``);
      const own =
        typeof operation === "object"
          ? resolveObjectLiteral(getPropertyValue(operation, "validate"), `\`${key}.validate\``)
          : operation;
      const ownAt = (
        (typeof operation === "object" && getPropertyValue(operation, "validate")) ||
        property.value
      ).start;

      const slots: SchemaSlot[] = [];
      const params = toLayeredSlot("params", undefined, shared, sharedAt);
      if (params) slots.push(params);

      for (const part of ["query", "headers"] as const) {
        const slot =
          typeof own === "string"
            ? { part, refused: own, at: ownAt }
            : toLayeredSlot(part, own && getPropertyValue(own, part), shared, sharedAt);
        if (slot) slots.push(slot);
      }

      if (typeof own === "string") slots.push({ part: "body", refused: own, at: ownAt });
      else if (own) {
        const body = getPropertyValue(own, "body");
        if (body) slots.push(...toBodySlots(body));
      }

      operations.push({ path, method: METHOD_BY_KEY[key as keyof typeof METHOD_BY_KEY], slots });
    }
  };

  // A call of a named function, and the function's name, the imported one for an import
  const resolveCall = (node: AnyNode): { call: AnyNode; name: string } | undefined => {
    const value = resolveNode(node);
    if (value.type !== "CallExpression" || value.callee.type !== "Identifier") return undefined;

    const [binding, ...more] = valueBindings.get(value.callee.name) ?? [];
    const name =
      binding?.kind === "import" && more.length === 0 ? binding.imported : value.callee.name;

    return { call: value, name };
  };

  // A record mounted at `base`, its paths read, else it stands unread for every path under it
  const addRecord = (call: AnyNode, base: string) => {
    const routes = resolveObjectLiteral(call.arguments[0], "the record");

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

    for (const [key, property] of getProperties(routes)) {
      const path = resolveRecordPath(base, key);
      const inner = resolveCall(property.value);

      if (inner?.name === "defineEndpoints") addRecord(inner.call, toRecordBase(path));
      else if (inner?.name === "defineEndpoint") addEndpoint(inner.call, path);
      else {
        // An endpoint or a record: either way, it may serve the path and any under it
        unread.push({
          path: toRecordBase(path) || "/",
          record: true,
          reason: `\`${key}\` is not a \`defineEndpoint\` or \`defineEndpoints\` call of this file`,
          at: property.value.start,
        });
      }
    }
  };

  const exportedCall = defaultExport && resolveCall(defaultExport);

  if (record) {
    if (exportedCall?.name === "defineEndpoints") {
      addRecord(exportedCall.call, toRecordBase(route));
    } else {
      unread.push({
        path: toRecordBase(route) || "/",
        record: true,
        reason: "the default export is not a `defineEndpoints` call of this file",
        at: defaultExport?.start ?? 0,
      });
    }
  } else if (exportedCall?.name === "defineEndpoint") addEndpoint(exportedCall.call, route);

  return { operations, units, unread };
}

// #region internal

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

interface Needs {
  readonly units: Set<number>;
  readonly imports: Map<string, SchemaImport>;
  readonly globals: Map<string, number>;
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

function getPatternNames(pattern: AnyNode | null | undefined): string[] {
  if (!pattern) return [];

  switch (pattern.type) {
    case "Identifier":
      return [pattern.name];
    case "ObjectPattern":
      return (pattern.properties as AnyNode[]).flatMap((property) =>
        getPatternNames(property.type === "RestElement" ? property.argument : property.value),
      );
    case "ArrayPattern":
      return (pattern.elements as AnyNode[]).flatMap(getPatternNames);
    case "AssignmentPattern":
      return getPatternNames(pattern.left);
    case "RestElement":
      return getPatternNames(pattern.argument);
    default:
      return [];
  }
}

// #endregion
