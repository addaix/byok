/**
 * The model call: turns "which service, which model, whose key" into a function, called from the
 * page straight to that service. Entry `@addaix/byok/call`.
 *
 * This is the only module that imports the AI SDK (`ai`; each `@ai-sdk/*` client is loaded by its
 * driver when a call is built). A page that imports this entry lazily (`await import('@addaix/byok/call')`)
 * keeps the SDK out of its first download; everything a settings page needs is in `byok`.
 *
 * The key read from the settings is sent to its own service and nowhere else: one driver per
 * service, and the registry below is a plain object, so which service gets which key is visible
 * in one place. Every failure comes back as a `ModelCallError`, a plain sentence that never
 * contains the key; a cancel stays an AbortError.
 */
import { APICallError, generateText, RetryError, type LanguageModel } from 'ai';
import { CATALOG, modelChoice, serviceInfo } from './catalog';
import { codeFor, plainError } from './errors';
import { resolveMessages, type MessagesInput } from './messages';
import { pickFuel, type FuelPick, type FuelUsage } from './fuel';
import type { ByokSettings } from './store';
import { anthropic } from './services/anthropic';
import { google } from './services/google';
import { openai } from './services/openai';
import type { CallOptions, Driver } from './services/driver';
import { isAbort, ModelCallError, promptNonText, promptText, type Catalog, type ModelCall, type ModelChoice, type ServiceId, type ServiceInfo } from './types';

export type { CallOptions, Driver } from './services/driver';

/** Every service byok can call. Adding one: a driver file, a line here, and a catalog entry. */
export const DRIVERS: Readonly<Record<ServiceId, Driver>> = { anthropic, openai, google };

/** Any failure of a model call as a `ModelCallError` whose message never contains the key. */
export function toModelCallError(
  error: unknown,
  info: Pick<ServiceInfo, 'name'>,
  { model = '', messages }: { model?: string; messages?: MessagesInput } = {},
): ModelCallError {
  if (error instanceof ModelCallError) return error;
  // The AI SDK retries a 429 or a 5xx, then throws a RetryError holding the last failure.
  const last = RetryError.isInstance(error) ? error.lastError : error;
  if (APICallError.isInstance(last)) {
    return plainError(codeFor(last.statusCode, last.responseBody ?? ''), info, { model, status: last.statusCode, messages });
  }
  // A browser reports "no network" and "refused by CORS" alike: a TypeError from fetch.
  if (last instanceof TypeError) return plainError('network', info, { model, messages });
  return plainError('failed', info, { model, messages });
}

export interface CallOptionsIn {
  /** The words of the error sentences, over the English (see `DEFAULT_MESSAGES`). */
  messages?: MessagesInput;
  /** The services and models offered (default: byok's catalog). */
  catalog?: Catalog;
  /** Replaces the network for every call (tests pass a fake transport). */
  fetch?: typeof globalThis.fetch;
}

/** One concrete choice: a service, a model id ('' for its default) and the key. */
export interface KeyedChoice {
  service: ServiceId;
  model: string;
  apiKey: string;
}

/** A language model ready for the AI SDK, with what it was built from (never the key). */
export interface ResolvedModel {
  service: ServiceInfo;
  model: ModelChoice;
  languageModel: LanguageModel;
  /** Pass as `providerOptions` to `generateText` / `streamText`. */
  providerOptions: CallOptions | undefined;
}

function driverFor(service: ServiceId): Driver {
  const driver = DRIVERS[service];
  if (!driver) throw new Error(`byok: no driver for the service "${String(service)}"`);
  return driver;
}

/** Checks the key at once (a `no_key` error before any request) and names the model to send. */
function prepare(choice: KeyedChoice, catalog: Catalog, messages?: MessagesInput) {
  const info = serviceInfo(choice.service, catalog);
  const driver = driverFor(choice.service);
  const apiKey = choice.apiKey.trim();
  if (!apiKey) throw plainError('no_key', info, { messages });
  return { info, driver, apiKey, model: modelChoice(choice.service, choice.model, catalog) };
}

/**
 * The AI SDK language model for a choice, for apps that call the SDK themselves (streaming, tool
 * calling). Map their failures with `toModelCallError(error, resolved.service, { model })`.
 */
export async function resolveChoice(choice: KeyedChoice, { catalog = CATALOG, fetch, messages }: CallOptionsIn = {}): Promise<ResolvedModel> {
  const { info, driver, apiKey, model } = prepare(choice, catalog, messages);
  const languageModel = await driver.languageModel(apiKey, model.id, { fetch });
  return { service: info, model, languageModel, providerOptions: driver.callOptions };
}

/** Reads the chosen service, model and key from the settings. */
async function choiceFrom(settings: ByokSettings, messages?: MessagesInput): Promise<KeyedChoice> {
  return readSettings(messages, async () => {
    const values = await settings.values();
    const service = values['text.service'];
    return { service, model: values['text.model'], apiKey: await settings.revealKey(service) };
  });
}

/** A read of the settings, its failure in byok's words: a host's storage may quote what it holds. */
async function readSettings<T>(messages: MessagesInput | undefined, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ModelCallError) throw error;
    const words = resolveMessages(messages);
    if (isAbort(error)) throw new DOMException(words['call.cancelled'], 'AbortError');
    throw new ModelCallError('no_source', words['panel.load_failed']);
  }
}

/** `resolveChoice` for what the settings say (their catalog unless `options.catalog` is given). */
export async function resolveModel(settings: ByokSettings, options: CallOptionsIn = {}): Promise<ResolvedModel> {
  return resolveChoice(await choiceFrom(settings, options.messages), { catalog: settings.catalog, ...options });
}

export interface ModelCallOptions extends CallOptionsIn {
  /** How often the AI SDK retries a rate limit or a server error before giving up (its default is 2). */
  maxRetries?: number;
  /** The cap on one reply, fixed or by prompt (its text, see `promptText`; default: the model's own limit). */
  maxOutputTokens?: number | ((prompt: string) => number);
  /** Provider options merged over the driver's (`{ anthropic: { effort: 'low' } }`). */
  providerOptions?: CallOptions;
  /**
   * Called once for every call the service answered, with the token usage it reported (thinking
   * tokens included in `outputTokens`), so a host can sum it and price it with `costOf`. That
   * includes a reply that is then refused here (cut off at the cap, declined, empty): the service
   * billed it all the same. Not called when no answer came (a network failure, a refusal such as a
   * bad key or a rate limit, a cancel). A service that reports none counts as 0. Absent: nothing changes.
   * A call answered by an AI fuel source (see `makeModelCall`) also says its `fuel`, and its `cost`
   * and `unit` when the source reports them.
   */
  onUsage?: (usage: FuelUsage) => void;
  /** A system prompt, sent with every call (to the service, or to a fuel source). */
  system?: string;
}

function mergeOptions(base: CallOptions | undefined, extra: CallOptions | undefined): CallOptions | undefined {
  if (!base) return extra;
  if (!extra) return base;
  const out: CallOptions = { ...base };
  for (const [name, opts] of Object.entries(extra)) out[name] = { ...base[name], ...opts };
  return out;
}

/**
 * The model function for a choice. Throws a `ModelCallError` ('no_key') at once when there is no
 * key, so a page can say so before any work starts; every later failure is a `ModelCallError`
 * too, except a cancel, which stays an AbortError.
 */
export function modelCall(choice: KeyedChoice, options: ModelCallOptions = {}): ModelCall {
  const { catalog = CATALOG, fetch, maxRetries = 2, maxOutputTokens, providerOptions, onUsage, messages, system } = options;
  const { info, driver, apiKey, model } = prepare(choice, catalog, messages);
  let languageModel: Promise<LanguageModel> | undefined;
  const load = () => {
    // Built on first use, and built again after a failed load (a flaky chunk download) rather
    // than failing every later call.
    languageModel ??= driver.languageModel(apiKey, model.id, { fetch }).catch((error: unknown) => {
      languageModel = undefined;
      throw error;
    });
    return languageModel;
  };
  const fail = (code: 'cut_off' | 'declined' | 'failed') => plainError(code, info, { model: model.id, messages });
  return async (prompt, { signal } = {}) => {
    // Pictures need a model that reads them: said at once, before any request, when the
    // catalog knows the model cannot (an unknown model is left to the service).
    if (model.vision === false && promptNonText(prompt).length) throw plainError('no_vision', info, { model: model.id, messages });
    try {
      const { text, finishReason, usage } = await generateText({
        model: await load(),
        ...(system ? { system } : {}),
        // Parts go in one user message, unchanged: the AI SDK takes text and image parts as they are.
        ...(typeof prompt === 'string' ? { prompt } : { messages: [{ role: 'user' as const, content: [...prompt] }] }),
        abortSignal: signal,
        maxRetries,
        maxOutputTokens: typeof maxOutputTokens === 'function' ? maxOutputTokens(promptText(prompt)) : maxOutputTokens,
        providerOptions: mergeOptions(driver.callOptions, providerOptions),
      });
      // The service answered, so it billed the call, whatever the answer is worth: its usage is
      // reported before the reply is judged.
      onUsage?.({ inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 });
      // Only a reply that finished is handed back. One that hit the cap is half an answer, a
      // declined one is no answer, and the rest ('error', 'interrupted', 'other') are failures,
      // however much text came with them.
      if (finishReason === 'length') throw fail('cut_off');
      if (finishReason === 'content-filter') throw fail('declined');
      if (finishReason !== 'stop' || !text.trim()) throw fail('failed'); // an empty reply is no answer either
      return text;
    } catch (error) {
      if (isAbort(error)) throw error;
      // Cancelled while a failure was arriving: still a cancel, and never the raw SDK error,
      // which carries the service's response body (it can quote the key).
      if (signal?.aborted) throw new DOMException(resolveMessages(messages)['call.cancelled'], 'AbortError');
      throw toModelCallError(error, info, { model: model.id, messages });
    }
  };
}

export interface MakeModelCallOptions extends ModelCallOptions {
  /**
   * The fuel to use, as `pickFuel` gave it: pass the pick the page showed the person ("included,
   * no extra spend") so the call uses exactly that fuel. Left out, the fuel is picked here.
   */
  pick?: FuelPick;
  /** Cancels the pick (the probes) when it is made here. Aborted before the call is ready: an AbortError, once a read under way has ended. */
  signal?: AbortSignal;
}

/**
 * The model function for what the settings say (reads them once, now; their catalog unless given).
 *
 * When the settings offer AI fuel sources (`fuel`), the fuel is picked once (`pickFuel`, here or
 * by the caller through `pick`), so a run never changes what pays halfway: the source the person
 * chose, or, on automatic, the first one that answers, else the person's own key. A chosen source
 * that is not answering is a `ModelCallError` at once ('no_source'), never a silent switch to a
 * paid key. The returned function carries the pick as `fuel`.
 */
export async function makeModelCall(settings: ByokSettings, options: MakeModelCallOptions = {}): Promise<ModelCall & { fuel?: FuelPick }> {
  const { pick: given, signal, ...callOptions } = options;
  options = callOptions;
  const stopIfCancelled = () => {
    if (signal?.aborted) throw new DOMException(resolveMessages(options.messages)['call.cancelled'], 'AbortError');
  };
  /** A cancel during `read` is an AbortError, whatever it said: a cancelled probe says "not answering". */
  const unlessCancelled = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read();
    } finally {
      stopIfCancelled();
    }
  };
  stopIfCancelled();
  if (settings.fuel?.length) {
    const pick = given ?? (await unlessCancelled(() => readSettings(options.messages, () => pickFuel(settings, { messages: options.messages, signal }))));
    if (pick.source) {
      if (!pick.status.ready) throw plainError(pick.status.code, { name: pick.status.label }, { messages: options.messages });
      const values = await unlessCancelled(() => readSettings(options.messages, () => settings.values()));
      const catalog = options.catalog ?? settings.catalog;
      const model = values['text.model'] ? modelChoice(values['text.service'], values['text.model'], catalog).id : undefined;
      const { maxOutputTokens, onUsage, messages, system } = options;
      const sourceCall = pick.source.modelCall({ model, system, maxOutputTokens, onUsage, messages });
      const name = pick.status.label;
      // A source that does not say it reads parts keeps the text-only contract it was written
      // for: a prompt with pictures is refused at once, never sent without them.
      const call: ModelCall = pick.source.parts
        ? (sourceCall as ModelCall)
        : (prompt, callOptions) => {
            if (promptNonText(prompt).length) return Promise.reject(plainError('no_vision', { name }, { model: model ?? '', messages }));
            return sourceCall(promptText(prompt), callOptions);
          };
      return Object.assign(call, { fuel: pick });
    }
    // the key, picked here or by the caller: today's call, with its id on onUsage
    const onUsage = options.onUsage;
    const keyed = modelCall(await unlessCancelled(() => choiceFrom(settings, options.messages)), {
      catalog: settings.catalog,
      ...options,
      ...(onUsage ? { onUsage: (u: FuelUsage) => onUsage({ ...u, fuel: pick.id, unit: 'usd' }) } : {}),
    });
    return Object.assign(keyed, { fuel: pick });
  }
  return modelCall(await unlessCancelled(() => choiceFrom(settings, options.messages)), { catalog: settings.catalog, ...options });
}
