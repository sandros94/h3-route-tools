import { createHash } from "node:crypto";

import MagicString from "magic-string";
import { ScopeTracker, isReferenceIdentifier, parseAndWalk, walk } from "oxc-walker";
import { createUnplugin } from "unplugin";
import type { UnpluginInstance } from "unplugin";

import type { AnyNode } from "./extract.ts";
import { toPosition } from "./link.ts";
import type { Position } from "./link.ts";
import { createFreeNamer } from "./render.ts";

const MACRO_NAME = "getEndpointSchemas";
/** The names of the macro, its deprecated `useEndpointSchemas` included. */
export const MACRO_NAMES: readonly string[] = [MACRO_NAME, "useEndpointSchemas"];
const RUNTIME_ENTRY = "h3-route-tools/nuxt/runtime";
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;
// As Nuxt finds the `<script>` blocks of a `.vue` file
const SFC_SCRIPT = /<script(?=\s|>)(?<attrs>[^>]*)>(?<content>[\s\S]*?)<\/script\s*>/dgi;
const LANG_ATTRIBUTE = /\blang\s*=\s*["']?([a-z]+)/i;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;
// The nodes of a type, whose names are never a value at runtime
const TYPE_NODES =
  /^TS(?:TypeAnnotation|TypeQuery|TypeAliasDeclaration|InterfaceDeclaration|TypeParameterInstantiation|TypeParameterDeclaration|DeclareFunction)$/;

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
 * The build plugin, for every builder Nuxt supports, replacing each `getEndpointSchemas(path)` call with an import of the route's client module.
 * It runs before the other transforms, on the source as written: the `<script>` blocks of a `.vue` file and JavaScript or TypeScript modules.
 * It handles `getEndpointSchemas`, and its deprecated name `useEndpointSchemas`, imported from `runtime` or `h3-route-tools/nuxt/runtime`, and with the `autoImported` names from `#imports` or left for the auto-import.
 * It throws, failing the build, for a call in a `.vue` template, code it cannot parse in a file using the function, any other use than a direct call with a string literal, and a path no route is declared as: naming the route `pattern` matches it to, else the unread record that may serve it. A namespace import passed on as a value or read with a key that is not a literal is a use too.
 * It reports to `warn` each operation of the route whose endpoint could not be read, and each name its files use that only the server auto-imports, which keeps the page from loading, once per version of a file.
 * Errors and warnings end with the location in the source, labelled by `name`.
 *
 * @example
 * addBuildPlugin(createSchemaMacro({ runtime, autoImported: ["getEndpointSchemas"], name: createFileNamer(nuxt), route: (path) => routes.get(path), pattern: () => undefined, record: () => undefined, warn: logger.warn }));
 */
export function createSchemaMacro({
  runtime,
  autoImported,
  name,
  route,
  pattern,
  record,
  warn,
}: {
  runtime: string;
  autoImported: readonly string[];
  name: (file: string, position: Position) => string;
  route: (path: string) => RouteSchemas | undefined;
  pattern: (path: string) => string | undefined;
  record: (path: string) => UnreadRecord | undefined;
  warn: (message: string) => void;
}): UnpluginInstance<void> {
  const runtimeId = withoutExtension(runtime);
  const isRuntimeSource = (source: string) =>
    source === RUNTIME_ENTRY ||
    (autoImported.length > 0 && source === "#imports") ||
    withoutExtension(source.replace(/^\/@fs/, "")) === runtimeId;
  // webpack and rspack pass a `.vue` file once per block, so a warning is reported once per version of a file
  const reported = new Set<string>();
  return createUnplugin(() => ({
    name: "h3-route-tools:endpoint-schema",
    enforce: "pre",
    transform: {
      filter: { id: { exclude: /^\0/ }, code: { include: [...MACRO_NAMES] } },
      handler(code, id) {
        const file = id.replace(/\?.*$/, "");

        // The `<script>` blocks of a `.vue` file, with their offset in the file and their language, or a script file as one block in the language of its extension
        let scripts: { start: number; content: string; lang: string }[] = [];
        if (file.endsWith(".vue")) {
          scripts = [...code.matchAll(SFC_SCRIPT)].map((match) => ({
            start: match.indices!.groups!.content![0],
            content: match.groups!.content!,
            lang: LANG_ATTRIBUTE.exec(match.groups!.attrs!)?.[1]?.toLowerCase() ?? "js",
          }));
        } else if (SCRIPT_FILE.test(file)) {
          const lang = /\.[cm]?ts$/.test(file)
            ? "ts"
            : file.endsWith(".tsx")
              ? "tsx"
              : file.endsWith(".jsx")
                ? "jsx"
                : "js";
          scripts = [{ start: 0, content: code, lang }];
        }

        // Vite's compiled `?vue&type=script` modules have no block, their source was read with the `.vue` file
        if (scripts.length === 0) return undefined;
        const withLocation = (message: string, offset: number) =>
          `${message} (at ${name(file, toPosition(code, offset))})`;
        const version = createHash("sha256").update(code).digest("hex");

        const warnOnce = (message: string) => {
          const key = `${file}\0${version}\0${message}`;
          if (reported.has(key)) return;
          reported.add(key);
          warn(message);
        };

        const blocks = scripts.map((script) => {
          const scope = new ScopeTracker({ preserveExitedScopes: true });
          const { program, errors } = parseAndWalk(script.content, `module.${script.lang}`, {
            scopeTracker: scope,
          }) as unknown as { program: AnyNode; errors: ParseError[] };
          scope.freeze();
          return { ...script, scope, program, errors };
        });

        // A use the parse missed would be left as it is, failing only when it runs
        if (
          scripts.some(({ content }) =>
            MACRO_NAMES.some((macroName) => content.includes(macroName)),
          )
        ) {
          for (const { start, errors } of blocks) {
            const [error] = errors;
            if (!error) continue;
            throw new Error(
              withLocation(
                `${MACRO_NAME}: the code calling it could not be read: ${error.message}`,
                start + (error.labels?.[0]?.start ?? 0),
              ),
            );
          }
        }

        // The blocks of a `.vue` file share its module scope
        const localNames = new Set<string>();
        const namespaces = new Set<string>();
        const topLevelNames = new Set<string>();
        for (const { program } of blocks) {
          for (const statement of program.body as AnyNode[]) {
            // The names the statement declares
            const target =
              statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;

            if (target?.type === "ImportDeclaration") {
              for (const specifier of target.specifiers as AnyNode[]) {
                topLevelNames.add(specifier.local.name);
              }
            } else if (
              (target?.type === "FunctionDeclaration" || target?.type === "ClassDeclaration") &&
              target.id
            ) {
              topLevelNames.add(target.id.name);
            } else if (target?.type === "VariableDeclaration") {
              for (const declarator of target.declarations as AnyNode[]) {
                if (declarator.id.type === "Identifier") topLevelNames.add(declarator.id.name);
              }
            }

            if (
              statement.type !== "ImportDeclaration" ||
              !isRuntimeSource(statement.source.value)
            ) {
              continue;
            }

            for (const specifier of statement.specifiers as AnyNode[]) {
              const imported = specifier.imported?.name ?? specifier.imported?.value;
              if (specifier.importKind === "type" || statement.importKind === "type") continue;

              if (specifier.type === "ImportSpecifier" && MACRO_NAMES.includes(imported)) {
                localNames.add(specifier.local.name);
              }

              if (specifier.type === "ImportNamespaceSpecifier")
                namespaces.add(specifier.local.name);
            }
          }
        }

        if (localNames.size === 0 && namespaces.size === 0 && autoImported.length === 0)
          return undefined;

        // A call in the template, outside the `<script>` blocks and HTML comments
        if (file.endsWith(".vue")) {
          const uncommented = code.replace(HTML_COMMENT, (comment) => " ".repeat(comment.length));
          const names = [
            ...localNames,
            ...autoImported.filter((macroName) => !topLevelNames.has(macroName)),
          ];
          const callees = [
            ...names.map(escapeIdentifier),
            ...[...namespaces].flatMap((namespace) =>
              MACRO_NAMES.map(
                (macroName) => `${escapeIdentifier(namespace)}\\s*\\.\\s*${macroName}`,
              ),
            ),
            ...[...namespaces].flatMap((namespace) =>
              MACRO_NAMES.map(
                (macroName) =>
                  `${escapeIdentifier(namespace)}\\s*\\[\\s*(?:"${macroName}"|'${macroName}'|\`${macroName}\`)\\s*\\]`,
              ),
            ),
          ];
          const callPattern = new RegExp(`(?<![\\w$.])(?:${callees.join("|")})\\s*\\(`, "g");

          for (const match of callees.length > 0 ? uncommented.matchAll(callPattern) : []) {
            if (
              scripts.some(
                ({ start, content }) =>
                  match.index >= start && match.index < start + content.length,
              )
            ) {
              continue;
            }

            throw new Error(
              withLocation(
                `${MACRO_NAME}: call it in a \`<script>\` block, not in the template`,
                match.index,
              ),
            );
          }
        }

        // Every use of the function, each a direct call or a build error, at its offset in the file
        const uses: { node: AnyNode; call?: AnyNode; start: number }[] = [];
        for (const { scope, program, start } of blocks) {
          // A name bound at the top level of the file, by this block or another
          const isTopLevel = (local: string, kind: "Import" | "any") => {
            const declaration = scope.getDeclaration(local);
            if (declaration) return kind === "any" || declaration.type === "Import";
            return topLevelNames.has(local);
          };

          walk(program as never, {
            scopeTracker: scope,
            enter(node: AnyNode, parent: AnyNode | null) {
              // A re-export names another module's export, not a use
              if (node.type === "ExportNamedDeclaration" && node.source) return this.skip();
              if (node.type === "ExportAllDeclaration") return this.skip();

              // A type reads the function's type, not the function
              if (
                TYPE_NODES.test(node.type) ||
                (node.type === "TSModuleDeclaration" && node.declare)
              ) {
                return this.skip();
              }

              const call =
                parent?.type === "CallExpression" && parent.callee === node ? parent : undefined;

              if (
                node.type === "MemberExpression" &&
                node.object.type === "Identifier" &&
                namespaces.has(node.object.name) &&
                isTopLevel(node.object.name, "Import")
              ) {
                // A computed key may be the function's name
                const key = node.computed ? getStringLiteral(node.property) : node.property.name;
                if (key === undefined || MACRO_NAMES.includes(key))
                  uses.push({ node, start, ...(call && { call }) });
                return;
              }

              if (node.type !== "Identifier" || node.name === undefined) return;
              if (!isReferenceIdentifier(node as never, parent as never)) return;

              // The namespace passed on as a value may reach the function
              if (namespaces.has(node.name) && isTopLevel(node.name, "Import")) {
                if (parent?.type !== "MemberExpression" || parent.object !== node) {
                  uses.push({ node, start });
                }

                return;
              }

              const isImported = localNames.has(node.name) && isTopLevel(node.name, "Import");
              const isAutoImported =
                autoImported.includes(node.name) && !isTopLevel(node.name, "any");
              if (isImported || isAutoImported) uses.push({ node, start, ...(call && { call }) });
            },
          });
        }

        if (uses.length === 0) return undefined;

        const freeName = createFreeNamer(code);
        const output = new MagicString(code);

        const localByModule = new Map<string, string>();
        for (const { node, call, start } of uses) {
          if (!call) {
            throw new Error(
              withLocation(
                `${MACRO_NAME}: call it directly, with the path as a string literal`,
                start + node.start,
              ),
            );
          }

          const args = call.arguments as AnyNode[];
          const path = getStringLiteral(args[0]);

          if (path === undefined || args.length > 1) {
            throw new Error(
              withLocation(
                `${MACRO_NAME}: pass the path as a string literal, which the module reads at build time`,
                start + call.start,
              ),
            );
          }

          const schemas = route(path);

          if (schemas === undefined) {
            const matched = pattern(path);
            const unread = record(path);
            const message = matched
              ? `${MACRO_NAME}: no route is declared as '${path}'. Pass the route's pattern: '${matched}'`
              : unread
                ? `${MACRO_NAME}: '${path}' may be served by the record mounted at '${unread.mount}', whose paths could not be read: ${unread.reason}`
                : `${MACRO_NAME}: no route serves '${path}'`;
            throw new Error(withLocation(message, start + call.start));
          }

          for (const { name: global, where } of schemas.serverOnly) {
            warnOnce(
              withLocation(
                `${MACRO_NAME}: \`${global}\`, used in ${where}, is a server auto-import the app does not have, so this page fails to load the schemas of '${path}'. If you need it in both the app and the server, move it to \`shared/utils/\``,
                start + call.start,
              ),
            );
          }

          for (const [operation, reason] of Object.entries(schemas.unread)) {
            warnOnce(
              withLocation(
                `${MACRO_NAME}: the endpoint serving ${operation} '${path}' could not be read, so ${operation} has no schemas: ${reason}`,
                start + call.start,
              ),
            );
          }

          let local = localByModule.get(schemas.module);
          if (local === undefined) {
            local = freeName(`routeSchemas${localByModule.size}`);
            localByModule.set(schemas.module, local);
          }

          output.overwrite(start + call.start, start + call.end, local);
        }

        const importLines = [...localByModule].map(
          ([module, local]) => `import ${local} from ${JSON.stringify(module)};`,
        );
        // At the start of the first block using it, after its directive prologue, such as "use strict"
        const firstBlock = blocks.find(
          ({ start }) => start === Math.min(...uses.map((use) => use.start)),
        )!;
        const directives = (firstBlock.program.body as AnyNode[]).filter((statement, i, body) =>
          body
            .slice(0, i + 1)
            .every((each) => each.type === "ExpressionStatement" && each.directive),
        );
        const prologueEnd = firstBlock.start + (directives.at(-1)?.end ?? 0);
        output.appendLeft(prologueEnd, `${prologueEnd > 0 ? "\n" : ""}${importLines.join("\n")}\n`);

        return { code: output.toString(), map: output.generateMap({ hires: true, source: id }) };
      },
    },
  }));
}

// #region internal

interface ParseError {
  readonly message: string;
  readonly labels?: readonly { readonly start: number }[];
}

function escapeIdentifier(name: string): string {
  return name.replace(/\$/g, "\\$");
}

// The value of a string literal argument, `undefined` for any other
function getStringLiteral(node: AnyNode | undefined): string | undefined {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;

  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0].value.cooked;
  }

  return undefined;
}

function withoutExtension(path: string): string {
  return path.replace(/\.(?:[cm]?[jt]sx?)$/, "");
}

// #endregion
