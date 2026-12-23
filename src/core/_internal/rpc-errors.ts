/** One protocol failure. Only code, message and the result of data() go on the wire. */
export interface ProtocolErrorDefinition {
  readonly code: number;
  readonly message: string;
  readonly status?: number;
  readonly data?: (...args: never[]) => unknown;
}

/** A deliberate failure from a specific protocol's catalog. */
export interface ProtocolError extends Error {
  readonly code: number;
  readonly data?: unknown;
  readonly status: number;
}

/** A constructor and recognizer bound to the same catalog, even across package copies. */
export interface ProtocolErrors<TArgs extends unknown[]> {
  new (...args: TArgs): ProtocolError;
  isProtocolError(value: unknown): value is ProtocolError;
}

/** Define named errors once. A data builder determines the remaining constructor arguments. */
export function defineErrors<const T extends Record<string, ProtocolErrorDefinition>>(
  definitions: T,
): ProtocolErrors<ArgumentsFor<T>> {
  const catalog = new Map<string, ProtocolErrorDefinition>();
  for (const [name, { code, message, status = 200, data }] of Object.entries(definitions)) {
    if (!Number.isInteger(code) || typeof message !== "string") {
      throw new TypeError(`Expected an integer code and a message for ${name}`);
    }
    checkErrorStatus(name, status);
    catalog.set(name, { code, message, status, data });
  }

  return class extends Error {
    readonly #code: number;
    readonly status: number;
    readonly data?: unknown;

    constructor(...args: ArgumentsFor<T>) {
      const [name, ...values] = args;
      const entry = catalog.get(name);
      if (!entry) throw new TypeError(`Unknown protocol error: ${name}`);
      super(entry.message);
      this.name = "ProtocolError";
      this.#code = entry.code;
      this.status = entry.status ?? 200;
      // The selected key determines the builder's parameters in ArgumentsFor.
      this.data = entry.data?.(...(values as never[]));
    }

    get code(): number {
      return this.#code;
    }

    static isProtocolError(value: unknown): value is ProtocolError {
      return typeof value === "object" && value !== null && #code in value;
    }
  };
}

/** Protocol errors need an HTTP status that can carry the JSON-RPC error body. */
export function checkErrorStatus(name: string, status: number): void {
  if (!Number.isInteger(status) || (status !== 200 && (status < 400 || status > 599))) {
    throw new TypeError(`Expected HTTP 200 or an error status for ${name}`);
  }
}

type ArgumentsFor<T> = {
  [K in keyof T & string]: [
    name: K,
    ...(T[K] extends { data: (...args: infer A) => unknown } ? A : []),
  ];
}[keyof T & string];
