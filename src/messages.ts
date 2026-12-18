/**
 * Every word byok shows a person, in one typed record, so a host whose interface is not English
 * can supply its own. Entry `@addaix/byok` (no React, no AI SDK).
 *
 * `DEFAULT_MESSAGES` is the English record: the keys a translation has, and the placeholders
 * (`{name}`, `{model}`, ...) each sentence may use. A host passes `messages` to `ByokPanel`,
 * `KeyField`, `OtherKeys`, `modelCall` and the wording helpers: a partial record, merged over the
 * English. To have a translation checked for completeness, type it `Messages` (a missing key is a
 * type error); `resolveMessages` fills any gap from the English.
 */

/** The English words. Placeholders in braces are filled by `fill`. */
const ENGLISH = {
  // The panel
  'panel.loading': 'Loading the AI settings…',
  'panel.load_failed': 'Could not read the AI settings.',
  'panel.try_again': 'Try again',
  'panel.service': 'AI service',
  'panel.model': 'Model',
  'panel.default_suffix': ' (default)',
  'panel.no_vision_suffix': ' (cannot read images)',
  'panel.service_save_failed': 'Could not save the AI service.',
  'panel.model_save_failed': 'Could not save the model.',
  'panel.forgot': 'Forgot the {name} key.',
  'panel.forget_failed': 'Could not forget the {name} key. Try again.',
  'panel.saved': 'Saved the {name} key.',
  'panel.restored': 'Restored the {name} key.',
  'panel.restore_failed': 'Could not restore the {name} key.',
  'panel.undo': 'Undo',
  'panel.undo_label': 'Undo forgetting the {name} key',
  'schema.model_help': "Empty means the service's default model.",
  // A key field
  'key.label': 'Your {name} key',
  'key.paste_first': 'Paste your key first.',
  'key.save_failed': 'Could not save the key. It is still in the field; try again.',
  'key.save': 'Save key',
  'key.keep': 'Keep the saved key',
  'key.replace': 'Replace',
  'key.forget': 'Forget this key',
  'key.forget_label': 'Forget this {name} key',
  // What a saved key shows in place of itself: never the key, never a backend's own mask
  'key.masked': '•••• (set)',
  'key.sent_when': 'when you use it',
  'key.sent_to': 'Sent only to {name}, {when}.',
  // Where the key is kept, then where it is sent: one template, so another language can order them
  'key.where_sent': '{where} {sent}',
  'key.get': 'Get {article} {name} key',
  'key.article_a': 'a',
  'key.article_an': 'an',
  // Other keys
  'other.title': 'Other keys kept here',
  'other.item': '{name} key',
  // Where a key is kept (the own store's default; pass `where` to the store to replace it)
  'store.in_this_browser':
    'Kept in this browser, on this device. Anyone using this browser profile, and any other page of this site, can read it.',
  // The message of the AbortError a cancelled call throws
  'call.cancelled': 'The call was cancelled.',
  // Error sentences, one per `ModelCallError.code`
  'error.no_key': 'No {name} key is set. Add yours in Settings.',
  'error.bad_key': '{name} refused the key. Check it in Settings, or paste a new one.',
  'error.no_credit': '{name} says the account behind this key has no credit left. Add credit in your {name} account, then try again.',
  'error.rate_limit': '{name} is limiting how fast this key can be used. Wait a minute, then try again.',
  'error.model': '{name} does not offer the model "{model}" to this key. Pick another model in Settings.',
  'error.busy': '{name} is busy or failing at the moment. Try again in a few minutes.',
  'error.network': 'Could not reach {name}. Check your connection, then try again.',
  'error.cut_off': 'The reply from {name} was cut off before it finished, so it was not used.',
  'error.declined': '{name} declined to answer this request.',
  'error.failed': 'The call to {name} failed.',
  'error.answered': '{sentence} It answered {status}.',
  'error.no_source': '{name} is not answering. Start it, or pick another AI fuel in Settings.',
  'error.no_vision': '{name} cannot look at pictures with this choice. Pick a model or AI fuel that reads images in Settings.',
  // AI fuel: what pays for a call (shown only when the app offers more than the key)
  'fuel.title': 'AI fuel',
  'fuel.help': 'What pays for the AI. Automatic uses the first one that answers, then your own key.',
  'fuel.auto': 'Automatic',
  'fuel.key': 'Your own key',
  'fuel.key_label': 'Your {name} key',
  'fuel.line': '{label}: {state}',
  'fuel.included': 'included, no extra spend',
  'fuel.allowance': " · {percent}% of {window} used",
  'fuel.window.week': "this week's allowance",
  'fuel.window.five_hours': "the 5-hour allowance",
  'fuel.window.hour': "this hour's allowance",
  'fuel.window.day': "today's allowance",
  'fuel.window.month': "this month's allowance",
  'fuel.window.other': 'the {name} allowance',
  'fuel.not_ready': 'not answering',
  'fuel.no_key': 'no key set',
  'fuel.no_credit': 'no credit left',
  'fuel.checking': 'checking…',
  'fuel.credits': 'about {credits} credits',
  'fuel.balance': ' ({balance} left)',
  'fuel.check': 'Check again',
  'fuel.save_failed': 'Could not save the choice of AI fuel.',
  // Cost and price wording
  'cost.about': 'about {amount}',
  'cost.not_estimated': 'cost not estimated',
  'cost.sent': 'Sent about {words} words ({cost})',
  'price.known': '${input} per million tokens sent, ${output} per million in replies.',
  'price.unknown': 'No price is known here for this model, so a request shows "cost not estimated".',
} as const;

export const DEFAULT_MESSAGES = Object.freeze(ENGLISH);

/** A complete record of words: type a translation as this to make a missing key a type error. */
export type Messages = { readonly [K in keyof typeof ENGLISH]: string };
/** What a host passes: any subset, merged over the English. */
export type MessagesInput = Partial<Messages>;
export type MessageKey = keyof Messages;

/** The English words, with the host's over them (a key left out, or `undefined`, stays English). */
export function resolveMessages(messages?: MessagesInput): Messages {
  if (!messages) return DEFAULT_MESSAGES;
  const merged: Record<string, string> = { ...DEFAULT_MESSAGES };
  for (const [key, value] of Object.entries(messages)) if (typeof value === 'string') merged[key] = value;
  return merged as unknown as Messages;
}

/** A translation's trouble with one sentence: placeholders the English does not have, and the English's that it leaves out. */
export interface MessageProblem {
  key: MessageKey;
  unknown: string[];
  missing: string[];
}

const placeholdersOf = (text: string): string[] => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))];

/**
 * Check a (partial) translation against the English: for each sentence it has, the
 * `{placeholders}` it writes that the English never fills (the person would see the braces) and
 * those of the English it leaves out. `[]` means nothing to look at. A type cannot say this, so run
 * it in a test of the translation.
 */
export function checkMessages(messages: MessagesInput): MessageProblem[] {
  const problems: MessageProblem[] = [];
  for (const key of Object.keys(DEFAULT_MESSAGES) as MessageKey[]) {
    const text = messages[key];
    if (typeof text !== 'string') continue;
    const english = placeholdersOf(DEFAULT_MESSAGES[key]);
    const written = placeholdersOf(text);
    const unknown = written.filter((p) => !english.includes(p));
    const missing = english.filter((p) => !written.includes(p));
    if (unknown.length || missing.length) problems.push({ key, unknown, missing });
  }
  return problems;
}

/** A sentence with its `{placeholders}` filled; one with no value given is left as written. */
export function fill(template: string, values: Readonly<Record<string, string | number>> = {}): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : whole));
}

/** `fill` over the message for a key: `say(messages, 'error.model', { name, model })`. */
export function say(messages: Messages, key: MessageKey, values?: Readonly<Record<string, string | number>>): string {
  return fill(messages[key], values);
}
