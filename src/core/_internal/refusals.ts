/**
 * The refusals both the definition types of `defineEndpoint` and its runtime checks give, so a mistake reads the same in the editor and at run time. A type reads one as `(typeof REFUSALS)["bodyless"]`.
 *
 * @example
 * refuse({ at: "validate.body.", reason: REFUSALS.bodyless });
 */
export const REFUSALS = {
  mediaType: "is not a media type",
  mediaTypeParameters: "declare it without parameters or whitespace",
  mediaTypeWildcard: "`*` as the type matches no request, declare `*/*` or name the type",
  mediaTypeCase: "declare it lowercase",
  mediaTypeToken: "its type and subtype take one or more letters, digits or !#$%&'*+-.^_`|~",
  validateKey: "is not a validate key",
  sharedValidateKey: "is not a shared validate key",
  rawKey: "is not a raw key",
  bodyKey: "is not a body descriptor key",
  responseKey: "is not a response key",
  statusCode: "is not a status code",
  emptyDescriptor: "declares neither headers nor body",
  bodyless: "is never sent: Fetch sends no body with GET or HEAD",
} as const;
