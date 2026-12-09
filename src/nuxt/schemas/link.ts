import type { Nuxt } from "@nuxt/schema";
import { link } from "clickable-path";
import { reverseResolveAlias } from "pathe/utils";

/** A 1-based line and column in a file. */
export interface Position {
  readonly line: number;
  readonly column: number;
}

/**
 * The 1-based line and column of an offset in `code`.
 *
 * @example
 * toPosition("a\nbc", 3); // { line: 2, column: 2 }
 */
export function toPosition(code: string, offset: number): Position {
  const preceding = code.slice(0, offset);
  return { line: preceding.split("\n").length, column: offset - preceding.lastIndexOf("\n") };
}

/**
 * Returns a namer of files for the terminal, as Nuxt names them: an alias label such as `~~/server/api/notes.post.ts:3:5`, which opens the file where the terminal supports links.
 *
 * @example
 * const name = createFileNamer(nuxt);
 * logger.warn(`left out: ${name(file, toPosition(code, offset))}`);
 */
export function createFileNamer(nuxt: Nuxt): (file: string, position?: Position) => string {
  // `~` and `~~` name the same dirs, as Nuxt labels them
  const aliases = Object.fromEntries(
    Object.entries(nuxt.options.alias).filter(([alias]) => alias !== "@" && alias !== "@@"),
  );
  return (file, position) =>
    link(file, {
      ...position,
      cwd: nuxt.options.rootDir,
      formatter: (absolute, line, column) =>
        (reverseResolveAlias(absolute, aliases).pop() || absolute) +
        (line === undefined ? "" : `:${line}${column === undefined ? "" : `:${column}`}`),
    });
}
