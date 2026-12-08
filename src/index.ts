/**
 * byok: bring your own AI keys, for browser apps.
 *
 * The settings for "which AI service, which model, whose key" as one Zod schema a host can mount,
 * byok's own store for them in this browser, the cost estimate, and the error sentences. This entry
 * has no AI SDK and no React: the call is `@addaix/byok/call`, the key field `@addaix/byok/react`.
 * AI fuel (`fuel`, `pickFuel`, `endpointSource`) lets an app offer other ways to pay than a key.
 */
export * from './types';
export * from './catalog';
export { SENTENCES, plainError, sentenceFor, codeFor } from './errors';
export * from './messages';
export * from './schema';
export {
  adoptKeys,
  createByokStore,
  DEFAULT_NAMESPACE,
  deviceSecretBackend,
  fromSection,
  IN_THIS_BROWSER,
  sectionKeys,
  type ByokSettings,
  type ByokStore,
  type ByokView,
  type SecretRecord,
  type ValuesRecord,
} from './store';
export * from './estimate';
export * from './fuel';
export { endpointSource, FUEL_WIRE, type EndpointSourceOptions } from './endpoint';
