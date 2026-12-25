/**
 * A failed model call as a plain sentence a person can act on, never containing the key.
 *
 * The services' own error texts are deliberately NOT passed on: OpenAI's "Incorrect API key
 * provided: sk-abc...xyz" quotes part of the key, and any text from a service could. Each code has
 * a fixed sentence written here; the only things taken from a failure are its HTTP status and a
 * few known words of its body (read, never shown). Mapping an AI SDK error to a code is in
 * `call.ts` (`toModelCallError`), the one module that imports the SDK.
 */
import { DEFAULT_MESSAGES, resolveMessages, say, type MessagesInput } from './messages';
import { isAbort, ModelCallError, type ModelCallErrorCode, type ServiceInfo } from './types';

/** The English sentence for each code; `{name}` is the service's name, `{model}` the model id. */
export const SENTENCES: Readonly<Record<ModelCallErrorCode, string>> = {
  no_key: DEFAULT_MESSAGES['error.no_key'],
  bad_key: DEFAULT_MESSAGES['error.bad_key'],
  no_credit: DEFAULT_MESSAGES['error.no_credit'],
  rate_limit: DEFAULT_MESSAGES['error.rate_limit'],
  model: DEFAULT_MESSAGES['error.model'],
  busy: DEFAULT_MESSAGES['error.busy'],
  network: DEFAULT_MESSAGES['error.network'],
  cut_off: DEFAULT_MESSAGES['error.cut_off'],
  declined: DEFAULT_MESSAGES['error.declined'],
  failed: DEFAULT_MESSAGES['error.failed'],
  no_source: DEFAULT_MESSAGES['error.no_source'],
  no_vision: DEFAULT_MESSAGES['error.no_vision'],
};

interface SentenceOptions {
  model?: string;
  status?: number;
  /** The host's words, over the English (see `DEFAULT_MESSAGES`). */
  messages?: MessagesInput;
}

/**
 * The sentence for a code, in the host's words when `messages` is given. For a host that maps
 * `ModelCallError.code` to its own text, and for `plainError`.
 */
export function sentenceFor(code: ModelCallErrorCode, info: Pick<ServiceInfo, 'name'>, { model = '', status, messages }: SentenceOptions = {}): string {
  const words = resolveMessages(messages);
  const sentence = say(words, `error.${code}`, { name: info.name, model });
  return code === 'failed' && status ? say(words, 'error.answered', { sentence, status }) : sentence;
}

/** The error for a code, as its fixed sentence. */
export function plainError(code: ModelCallErrorCode, info: Pick<ServiceInfo, 'name'>, options: SentenceOptions = {}): ModelCallError {
  return new ModelCallError(code, sentenceFor(code, info, options), options.status);
}

/** The error a cancelled call or read ends in: always this one, never the `AbortError` that was caught. */
export function cancelled(messages?: MessagesInput): DOMException {
  return new DOMException(resolveMessages(messages)['call.cancelled'], 'AbortError');
}

/**
 * A read of the settings, its failure in byok's words: a host's storage may quote what it holds.
 * A `ModelCallError` passes as it is, so a host can say its own sentence.
 */
export async function readSettings<T>(messages: MessagesInput | undefined, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ModelCallError) throw error;
    if (isAbort(error)) throw cancelled(messages);
    throw new ModelCallError('no_source', resolveMessages(messages)['panel.load_failed']);
  }
}

/**
 * What the services say when the account cannot pay, whatever the status: OpenAI, Google and Anthropic
 * answer 429 for some of these too. A cap on spending counts, since no wait of minutes lifts it.
 */
const NO_CREDIT_WORDS = [
  'credit balance', // Anthropic
  'insufficient_quota', 'billing_not_active', 'credit_balance_exhausted', // OpenAI
  'credits are depleted', 'spending cap', // Google
  'spend_limit', // OpenAI's `…_spend_limit_exceeded`, Anthropic's `enforced_spend_limit_reached`
];

/**
 * Whether a body (in lower case) says the account cannot pay. The bare word "billing" says so except in a
 * 429: Google's per-minute limit asks the reader to check "your plan and billing details", and that one
 * passes after a wait, while `no_credit` tells a host not to try again.
 */
function saysNoCredit(status: number, said: string): boolean {
  return NO_CREDIT_WORDS.some((words) => said.includes(words)) || (status !== 429 && said.includes('billing'));
}

/** Which code an HTTP status and response body mean. The body is read for a few known words only. */
export function codeFor(status: number | undefined, body: string): ModelCallErrorCode {
  const said = body.toLowerCase();
  if (status === undefined) return 'network';
  if (status === 401) return 'bad_key';
  // Google answers a bad key with 400 and API_KEY_INVALID.
  if (said.includes('api_key_invalid') || said.includes('api key not valid')) return 'bad_key';
  if (status === 402 || saysNoCredit(status, said)) return 'no_credit';
  if (status === 403) return 'bad_key'; // a key without permission for this use
  if (status === 404 || said.includes('model_not_found') || (status === 400 && said.includes('model:'))) return 'model';
  if (status === 429) return 'rate_limit';
  if (status >= 500) return 'busy'; // 529 is Anthropic's "overloaded"
  return 'failed';
}
