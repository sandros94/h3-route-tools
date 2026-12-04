/**
 * The refusals both the definition types of `defineEndpoint` and its runtime checks give, so a mistake reads the same in the editor and at run time. A type reads one as `(typeof REFUSALS)["bodyless"]`.
 *
 * @example
 * refuse({ at: "validate.body.", reason: REFUSALS.bodyless });
 */
export const REFUSALS = {
  mediaType: "is not a media type",
  mediaTypeParameters: "declare it without parameters or whitespace",
  mediaTypeWildcard: "`*` stands only for a whole subtype (type/*) or for both (*/*)",
  mediaTypeCase: "declare it lowercase",
  validateKey: "is not a validate key",
  sharedValidateKey: "is not a shared validate key",
  rawKey: "is not a raw key",
  responseKey: "is not a response key",
  statusCode: "is not a status code",
  emptyDescriptor: "declares neither headers nor body",
  bodyless: "is never sent: Fetch sends no body with GET or HEAD",
} as const;
