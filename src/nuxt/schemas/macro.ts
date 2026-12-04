import { createHash } from "node:crypto";

import MagicString from "magic-string";
import { ScopeTracker, isReferenceIdentifier, parseAndWalk, walk } from "oxc-walker";
import { createUnplugin } from "unplugin";
import type { UnpluginInstance } from "unplugin";

import { positionOf } from "./link.ts";
import type { Position } from "./link.ts";
import { freeName } from "./render.ts";

const SCRIPT = /\.[cm]?[jt]sx?$/;
// As Nuxt finds the `<script>` blocks of a `.vue` file
const SFC_SCRIPT = /<script(?=\s|>)(?<attrs>[^>]*)>(?<content>[\s\S]*?)<\/script\s*>/dgi;
const LANG = /\blang\s*=\s*["']?([a-z]+)/i;
const COMMENT = /<!--[\s\S]*?-->/g;
// The nodes of a type, whose names are never a value at runtime
const TYPES =
  /^TS(?:TypeAnnotation|TypeQuery|TypeAliasDeclaration|InterfaceDeclaration|TypeParameterInstantiation|TypeParameterDeclaration|DeclareFunction)$/;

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
 * A route's client module, by operation why one without schemas could not be read (`unread`), and the names its files use that only the server auto-imports (`serverOnly`), each with where it is used.
 */
export interface RouteSchemas {
  readonly module: string;
  readonly unread: Readonly<Record<string, string>>;
  readonly serverOnly: readonly ServerOnlyName[];
}

/** A name a schema uses that only the server auto-imports, and where it is used. */
export interface ServerOnlyName {
  readonly name: string;
  readonly where: string;
}

/** A record whose paths could not be read: where it is mounted, and why. */
export interface UnreadRecord {
  readonly mount: string;
  readonly reason: string;
}

/**
 * The build plugin, for every builder Nuxt supports, replacing each `useEndpointSchemas(path)` call with an import of the route's client module.
 * It runs before the other transforms, on the source as written: the `<script>` blocks of a `.vue` file and JavaScript or TypeScript modules.
 * It handles `useEndpointSchemas` imported from `runtime` or `h3-route-tools/nuxt/runtime`, and with `autoImported` from `#imports` or left for the auto-import.
 * It throws, failing the build, for a call in a `.vue` template, code it cannot parse in a file using the function, any other use than a direct call with a string literal, and a path no route is declared as: naming the route `pattern` matches it to, else the unread record that may serve it. A namespace import passed on as a value or read with a key that is not a literal is a use too.
 * It reports to `warn` each operation of the route whose endpoint could not be read, and each name its files use that only the server auto-imports, which keeps the page from loading, once per version of a file.
 * Errors and warnings end with the location in the source, labelled by `name`.
 *
 * @example
 * addBuildPlugin(schemaMacro({ runtime, autoImported: true, name: fileNamer(nuxt), route: (path) => routes.get(path), pattern: () => undefined, record: () => undefined, warn: logger.warn }));
 */
export function schemaMacro({
  runtime,
  autoImported,
  name,
  route,
  pattern,
  record,
  warn,
}: {
  runtime: string;
  autoImported: boolean;
  name: (file: string, position: Position) => string;
  route: (path: string) => RouteSchemas | undefined;
  pattern: (path: string) => string | undefined;
  record: (path: string) => UnreadRecord | undefined;
  warn: (message: string) => void;
}): UnpluginInstance<void> {
  const runtimeId = withoutExtension(runtime);
  const ours = (from: string) =>
    from === RUNTIME_ENTRY ||
    (autoImported && from === "#imports") ||
    withoutExtension(from.replace(/^\/@fs/, "")) === runtimeId;
  // webpack and rspack pass a `.vue` file once per block, so a warning is reported once per version of a file
  const reported = new Set<string>();
  return createUnplugin(() => ({
    name: "h3-route-tools:endpoint-schema",
    enforce: "pre",
    transform: {
      filter: { id: { exclude: /^\0/ }, code: { include: NAME } },
      handler(code, id) {
        const file = id.replace(/\?.*$/, "");
        const sources = file.endsWith(".vue")
          ? scriptBlocks(code)
          : SCRIPT.test(file)
            ? [{ start: 0, content: code, lang: langOf(file) }]
            : [];
        // Vite's compiled `?vue&type=script` modules have no block, their source was read with the `.vue` file
        if (sources.length === 0) return undefined;
        const at = (message: string, offset: number) =>
          `${message} (at ${name(file, positionOf(code, offset))})`;
        const version = createHash("sha256").update(code).digest("hex");
        const report = (message: string) => {
          const key = `${file}\0${version}\0${message}`;
          if (reported.has(key)) return;
          reported.add(key);
          warn(message);
        };

        const blocks = sources.map((source) => {
          const scope = new ScopeTracker({ preserveExitedScopes: true });
          const { program, errors } = parseAndWalk(source.content, `module.${source.lang}`, {
            scopeTracker: scope,
          }) as unknown as { program: AnyNode; errors: ParseError[] };
          scope.freeze();
          return { ...source, scope, program, errors };
        });
        // A use the parse missed would be left as it is, failing only when it runs
        if (sources.some(({ content }) => content.includes(NAME))) {
          for (const { start, errors } of blocks) {
            const [error] = errors;
            if (!error) continue;
            throw new Error(
              at(
                `${NAME}: the code calling it could not be read: ${error.message}`,
                start + (error.labels?.[0]?.start ?? 0),
              ),
            );
          }
        }
        // The blocks of a `.vue` file share its module scope
        const locals = new Set<string>();
        const namespaces = new Set<string>();
        const declared = new Set<string>();
        for (const { program } of blocks) {
          for (const statement of program.body as AnyNode[]) {
            for (const name of declaredNames(statement)) declared.add(name);
            if (statement.type !== "ImportDeclaration" || !ours(statement.source.value)) continue;
            for (const specifier of statement.specifiers as AnyNode[]) {
              const imported = specifier.imported?.name ?? specifier.imported?.value;
              if (specifier.importKind === "type" || statement.importKind === "type") continue;
              if (specifier.type === "ImportSpecifier" && imported === NAME) {
                locals.add(specifier.local.name);
              }
              if (specifier.type === "ImportNamespaceSpecifier")
                namespaces.add(specifier.local.name);
            }
          }
        }
        if (locals.size === 0 && namespaces.size === 0 && !autoImported) return undefined;

        // A call in the template, outside the `<script>` blocks and HTML comments
        if (file.endsWith(".vue")) {
          const template = code.replace(COMMENT, (comment) => " ".repeat(comment.length));
          const names = [...locals, ...(autoImported && !declared.has(NAME) ? [NAME] : [])];
          const callee = [
            ...names.map(escape),
            ...[...namespaces].map((namespace) => `${escape(namespace)}\\s*\\.\\s*${NAME}`),
            ...[...namespaces].map(
              (namespace) =>
                `${escape(namespace)}\\s*\\[\\s*(?:"${NAME}"|'${NAME}'|\`${NAME}\`)\\s*\\]`,
            ),
          ];
          const calls = new RegExp(`(?<![\\w$.])(?:${callee.join("|")})\\s*\\(`, "g");
          for (const match of callee.length > 0 ? template.matchAll(calls) : []) {
            if (sources.some(({ start, content }) => inside(match.index, start, content))) continue;
            throw new Error(
              at(`${NAME}: call it in a \`<script>\` block, not in the template`, match.index),
            );
          }
        }

        // Every use of the function, each a direct call or a build error, at its offset in the file
        const uses: { node: AnyNode; call?: AnyNode; start: number }[] = [];
        for (const { scope, program, start } of blocks) {
          // A name bound at the top level of the file, by this block or another
          const topLevel = (name: string, kind: "Import" | "any") => {
            const declaration = scope.getDeclaration(name);
            if (declaration) return kind === "any" || declaration.type === "Import";
            return declared.has(name);
          };
          walk(program as never, {
            scopeTracker: scope,
            enter(node: AnyNode, parent: AnyNode | null) {
              // A re-export names another module's export, not a use
              if (node.type === "ExportNamedDeclaration" && node.source) return this.skip();
              if (node.type === "ExportAllDeclaration") return this.skip();
              // A type reads the function's type, not the function
              if (TYPES.test(node.type) || (node.type === "TSModuleDeclaration" && node.declare)) {
                return this.skip();
              }
              const call =
                parent?.type === "CallExpression" && parent.callee === node ? parent : undefined;
              if (
                node.type === "MemberExpression" &&
                node.object.type === "Identifier" &&
                namespaces.has(node.object.name) &&
                topLevel(node.object.name, "Import")
              ) {
                // A computed key may be the function's name
                const key = node.computed ? literalOf(node.property) : node.property.name;
                if (key === undefined || key === NAME)
                  uses.push({ node, start, ...(call && { call }) });
                return;
              }
              if (node.type !== "Identifier" || node.name === undefined) return;
              if (!isReferenceIdentifier(node as never, parent as never)) return;
              // The namespace passed on as a value may reach the function
              if (namespaces.has(node.name) && topLevel(node.name, "Import")) {
                if (parent?.type !== "MemberExpression" || parent.object !== node) {
                  uses.push({ node, start });
                }
                return;
              }
              const bound = locals.has(node.name) && topLevel(node.name, "Import");
              const unbound = autoImported && node.name === NAME && !topLevel(NAME, "any");
              if (bound || unbound) uses.push({ node, start, ...(call && { call }) });
            },
          });
        }
        if (uses.length === 0) return undefined;

        const free = freeName(code);
        const output = new MagicString(code);
        const modules = new Map<string, string>();
        for (const { node, call, start } of uses) {
          if (!call) {
            throw new Error(
              at(
                `${NAME}: call it directly, with the path as a string literal`,
                start + node.start,
              ),
            );
          }
          const args = call.arguments as AnyNode[];
          const path = literalOf(args[0]);
          if (path === undefined || args.length > 1) {
            throw new Error(
              at(
                `${NAME}: pass the path as a string literal, which the module reads at build time`,
                start + call.start,
              ),
            );
          }
          const schemas = route(path);
          if (schemas === undefined) {
            const matched = pattern(path);
            const unread = record(path);
            throw new Error(
              at(
                matched
                  ? `${NAME}: no route is declared as '${path}'. Pass the route's pattern: '${matched}'`
                  : unread
                    ? `${NAME}: '${path}' may be served by the record mounted at '${unread.mount}', whose paths could not be read: ${unread.reason}`
                    : `${NAME}: no route serves '${path}'`,
                start + call.start,
              ),
            );
          }
          for (const { name: global, where } of schemas.serverOnly) {
            report(
              at(
                `${NAME}: \`${global}\`, used in ${where}, is a server auto-import the app does not have, so this page fails to load the schemas of '${path}'. If you need it in both the app and the server, move it to \`shared/utils/\``,
                start + call.start,
              ),
            );
          }
          for (const [operation, reason] of Object.entries(schemas.unread)) {
            report(
              at(
                `${NAME}: the endpoint serving ${operation} '${path}' could not be read, so ${operation} has no schemas: ${reason}`,
                start + call.start,
              ),
            );
          }
          let local = modules.get(schemas.module);
          if (local === undefined) {
            local = free(`routeSchemas${modules.size}`);
            modules.set(schemas.module, local);
          }
          output.overwrite(start + call.start, start + call.end, local);
        }
        const imports = [...modules].map(
          ([module, local]) => `import ${local} from ${JSON.stringify(module)};`,
        );
        // At the start of the first block using it, after its directive prologue, such as "use strict"
        const first = blocks.find(
          ({ start }) => start === Math.min(...uses.map((use) => use.start)),
        )!;
        const directives = (first.program.body as AnyNode[]).filter((statement, i, body) =>
          body
            .slice(0, i + 1)
            .every((each) => each.type === "ExpressionStatement" && each.directive),
        );
        const prologue = first.start + (directives.at(-1)?.end ?? 0);
        output.appendLeft(prologue, `${prologue > 0 ? "\n" : ""}${imports.join("\n")}\n`);
        return { code: output.toString(), map: output.generateMap({ hires: true, source: id }) };
      },
    },
  }));
}

interface ParseError {
  readonly message: string;
  readonly labels?: readonly { readonly start: number }[];
}

function escape(name: string): string {
  return name.replace(/\$/g, "\\$");
}

// The `<script>` blocks of a `.vue` file: their content, its offset in the file, and its language
function scriptBlocks(sfc: string): { start: number; content: string; lang: string }[] {
  return [...sfc.matchAll(SFC_SCRIPT)].map((match) => ({
    start: match.indices!.groups!.content![0],
    content: match.groups!.content!,
    lang: LANG.exec(match.groups!.attrs!)?.[1]?.toLowerCase() ?? "js",
  }));
}

function langOf(file: string): string {
  return /\.[cm]?ts$/.test(file)
    ? "ts"
    : file.endsWith(".tsx")
      ? "tsx"
      : file.endsWith(".jsx")
        ? "jsx"
        : "js";
}

function inside(offset: number, start: number, content: string): boolean {
  return offset >= start && offset < start + content.length;
}

// The names a top-level statement declares
function declaredNames(statement: AnyNode): string[] {
  const target = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
  if (!target) return [];
  if (target.type === "ImportDeclaration") {
    return (target.specifiers as AnyNode[]).map((specifier) => specifier.local.name);
  }
  if (target.type === "FunctionDeclaration" || target.type === "ClassDeclaration") {
    return target.id ? [target.id.name] : [];
  }
  if (target.type === "VariableDeclaration") {
    return (target.declarations as AnyNode[]).flatMap((declarator) =>
      declarator.id.type === "Identifier" ? [declarator.id.name] : [],
    );
  }
  return [];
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
