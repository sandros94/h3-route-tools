import MagicString from "magic-string";
import { ScopeTracker, isReferenceIdentifier, parseAndWalk, walk } from "oxc-walker";
import { createUnplugin } from "unplugin";
import type { UnpluginInstance } from "unplugin";

import { positionOf } from "./link.ts";
import type { Position } from "./link.ts";
import { freeName } from "./render.ts";

// oxc-walker yields ESTree nodes, read here by their fields
type AnyNode = {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: any;
};

const NAME = "useEndpointSchemas";
const RUNTIME_ENTRY = "h3-route-tools/nuxt/runtime";

/**
 * A route's client module, and by operation why one without schemas could not be read (`unread`).
 */
export interface RouteSchemas {
  readonly module: string;
  readonly unread: Readonly<Record<string, string>>;
}

/** A record whose paths could not be read: where it is mounted, and why. */
export interface UnreadRecord {
  readonly mount: string;
  readonly reason: string;
}

/**
 * The build plugin, for every builder Nuxt supports, replacing each `useEndpointSchemas(path)` call with an import of the route's client module.
 * It handles `useEndpointSchemas` imported from `runtime` or `h3-route-tools/nuxt/runtime`, and with `autoImported` from `#imports` or left for the auto-import.
 * It throws, failing the build, for any use other than a direct call with a string literal, and for a path no route serves, naming the unread record that may serve it.
 * It reports to `warn` each operation of the route whose endpoint could not be read.
 * Errors and warnings end with the call's location, labelled by `name`.
 *
 * @example
 * addBuildPlugin(schemaMacro({ runtime, autoImported: true, name: fileNamer(nuxt), route: (path) => routes.get(path), record: () => undefined, warn: logger.warn }));
 */
export function schemaMacro({
  runtime,
  autoImported,
  name,
  route,
  record,
  warn,
}: {
  runtime: string;
  autoImported: boolean;
  name: (file: string, position: Position) => string;
  route: (path: string) => RouteSchemas | undefined;
  record: (path: string) => UnreadRecord | undefined;
  warn: (message: string) => void;
}): UnpluginInstance<void> {
  const runtimeId = withoutExtension(runtime);
  const ours = (from: string) =>
    from === RUNTIME_ENTRY ||
    (autoImported && from === "#imports") ||
    withoutExtension(from.replace(/^\/@fs/, "")) === runtimeId;
  return createUnplugin(() => ({
    name: "h3-route-tools:endpoint-schema",
    enforce: "post",
    transform: {
      filter: { id: { exclude: /^\0/ }, code: { include: NAME } },
      handler(code, id) {
        const at = (message: string, offset: number) =>
          `${message} (at ${name(id.replace(/\?.*$/, ""), positionOf(code, offset))})`;
        const scope = new ScopeTracker({ preserveExitedScopes: true });
        const { program } = parseAndWalk(code, "module.jsx", {
          scopeTracker: scope,
        }) as unknown as {
          program: AnyNode;
        };
        scope.freeze();
        const locals = new Set<string>();
        const namespaces = new Set<string>();
        for (const statement of program.body as AnyNode[]) {
          if (statement.type !== "ImportDeclaration" || !ours(statement.source.value)) continue;
          for (const specifier of statement.specifiers as AnyNode[]) {
            const imported = specifier.imported?.name ?? specifier.imported?.value;
            if (specifier.type === "ImportSpecifier" && imported === NAME) {
              locals.add(specifier.local.name);
            }
            if (specifier.type === "ImportNamespaceSpecifier") namespaces.add(specifier.local.name);
          }
        }
        if (locals.size === 0 && namespaces.size === 0 && !autoImported) return undefined;

        // Every use of the function, each a direct call or a build error
        const uses: { node: AnyNode; call?: AnyNode }[] = [];
        const imported = (name: string) => scope.getDeclaration(name)?.type === "Import";
        walk(program as never, {
          scopeTracker: scope,
          enter(node: AnyNode, parent: AnyNode | null) {
            // A re-export names another module's export, not a use
            if (node.type === "ExportNamedDeclaration" && node.source) return this.skip();
            if (node.type === "ExportAllDeclaration") return this.skip();
            if (
              node.type === "MemberExpression" &&
              !node.computed &&
              node.object.type === "Identifier" &&
              namespaces.has(node.object.name) &&
              imported(node.object.name) &&
              node.property.name === NAME
            ) {
              uses.push({
                node,
                ...(parent?.type === "CallExpression" &&
                  parent.callee === node && { call: parent }),
              });
              return;
            }
            if (node.type !== "Identifier" || node.name === undefined) return;
            if (!isReferenceIdentifier(node as never, parent as never)) return;
            const bound = locals.has(node.name) && imported(node.name);
            const unbound =
              autoImported && node.name === NAME && scope.getDeclaration(NAME) === null;
            if (!bound && !unbound) return;
            uses.push({
              node,
              ...(parent?.type === "CallExpression" && parent.callee === node && { call: parent }),
            });
          },
        });
        if (uses.length === 0) return undefined;

        const free = freeName(code);
        const output = new MagicString(code);
        const modules = new Map<string, string>();
        for (const { node, call } of uses) {
          if (!call) {
            throw new Error(
              at(`${NAME}: call it directly, with the path as a string literal`, node.start),
            );
          }
          const args = call.arguments as AnyNode[];
          const path = literalOf(args[0]);
          if (path === undefined || args.length > 1) {
            throw new Error(
              at(
                `${NAME}: pass the path as a string literal, which the module reads at build time`,
                call.start,
              ),
            );
          }
          const schemas = route(path);
          if (schemas === undefined) {
            const unread = record(path);
            throw new Error(
              at(
                unread
                  ? `${NAME}: '${path}' may be served by the record mounted at '${unread.mount}', whose paths could not be read: ${unread.reason}`
                  : `${NAME}: no route serves '${path}'`,
                call.start,
              ),
            );
          }
          for (const [operation, reason] of Object.entries(schemas.unread)) {
            warn(
              at(
                `${NAME}: the endpoint serving ${operation} '${path}' could not be read, so ${operation} has no schemas: ${reason}`,
                call.start,
              ),
            );
          }
          let local = modules.get(schemas.module);
          if (local === undefined) {
            local = free(`routeSchemas${modules.size}`);
            modules.set(schemas.module, local);
          }
          output.overwrite(call.start, call.end, local);
        }
        const imports = [...modules].map(
          ([module, local]) => `import ${local} from ${JSON.stringify(module)};`,
        );
        // After the directive prologue, such as "use strict"
        const directives = (program.body as AnyNode[]).filter((statement, i, body) =>
          body
            .slice(0, i + 1)
            .every((each) => each.type === "ExpressionStatement" && each.directive),
        );
        const prologue = directives.at(-1)?.end ?? 0;
        output.appendLeft(prologue, `${prologue > 0 ? "\n" : ""}${imports.join("\n")}\n`);
        return { code: output.toString(), map: output.generateMap({ hires: true }) };
      },
    },
  }));
}

// The value of a string literal argument, `undefined` for any other
function literalOf(node: AnyNode | undefined): string | undefined {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0].value.cooked;
  }
  return undefined;
}

function withoutExtension(path: string): string {
  return path.replace(/\.(?:[cm]?[jt]sx?)$/, "");
}
