/**
 * AI fuel: what pays for a call. The person's own key in this browser is one kind of fuel; an
 * endpoint that holds the credential itself (a relay the app's operator runs, a helper on the
 * person's own machine) is another. An app lists the endpoints it can use as `fuel` on the
 * settings, and `makeModelCall` picks one per call: the one the person chose, or, set to
 * automatic, the first that answers, then the key.
 *
 * Entry `@addaix/byok` (no AI SDK, no React). The person's key is not a `FuelSource`: it is the
 * built-in last case of the picker, so settings without `fuel` behave exactly as before.
 */
import { CATALOG, serviceInfo } from './catalog';
import { readSettings } from './errors';
import { formatCost, type NumberOptions } from './estimate';
import { resolveMessages, say, type MessagesInput } from './messages';
import type { ByokSettings } from './store';
import type { ModelCall, ModelCallErrorCode, TextModelCall } from './types';

/**
 * What a run is counted in: dollars, credits, or `'none'` when this call is funded by something
 * other than a per-call charge to the person, such as an operator's relay or a flat allowance.
 */
export type FuelUnit = 'usd' | 'credits' | 'none';

/**
 * One usage window: its name (a plan's `seven_day`, `five_hour`…; a wallet cap's calendar `hour`, `day`, `week`,
 * `month`), the share used (0 to 1), when it resets (Unix seconds).
 */
export interface FuelWindow {
  window: string;
  used: number;
  resetsAt?: number;
}

/** How much of a plan's usage windows is used, as the endpoint last heard it (`asOf`, Unix seconds). */
export interface FuelAllowance {
  asOf?: number;
  windows: FuelWindow[];
}

/** Whether a fuel can answer now, and how the page should name it. */
export type FuelStatus =
  | { ready: true; label: string; unit: FuelUnit; balance?: number; allowance?: FuelAllowance }
  | { ready: false; label: string; code: ModelCallErrorCode };

/** What a source's call reports when it is answered: tokens, and the cost in its unit when known. */
export interface FuelUsage {
  inputTokens: number;
  outputTokens: number;
  /** In the source's unit (`none`: the list-price figure in dollars, for information), when it says. */
  cost?: number;
  unit?: FuelUnit;
  /** The id of the fuel that answered ('key' or a source's id). */
  fuel?: string;
  /** The model that answered, as the source names it. */
  model?: string;
}

/** The options a source's call takes (the subset of byok's call options that a source can honour). */
export interface SourceCallOptions {
  /** A model id, as a hint: the source uses it when it knows it, else its own default. */
  model?: string;
  /** A system prompt, when the app has one. */
  system?: string;
  maxOutputTokens?: number | ((prompt: string) => number);
  onUsage?: (usage: FuelUsage) => void;
  messages?: MessagesInput;
}

/** A way to fund a call other than the person's own key in this browser. */
export interface FuelSource {
  /** Stable, short, unique among an app's sources: it is what the person's choice stores. */
  readonly id: string;
  /** Can it answer now? Cheap, bounded in time, never throws. */
  probe(options?: { signal?: AbortSignal; fresh?: boolean }): Promise<FuelStatus>;
  /**
   * Reads prompts with parts (pictures): its `modelCall` takes a `Prompt`. Without it, byok
   * refuses a prompt with pictures for this source (`no_vision`) and hands it the text alone,
   * so a source written for text prompts (`(prompt: string) => ...`) keeps working, types and all.
   */
  readonly parts?: boolean;
  /**
   * Same contract as byok's call: the text, a `ModelCallError`, or an `AbortError`. A
   * `TextModelCall` unless `parts` is true.
   */
  modelCall(options?: SourceCallOptions): ModelCall | TextModelCall;
}

/**
 * A source whose call accepts a whole `Prompt`, as `endpointSource` returns, for callers that use
 * it directly. Through `makeModelCall` it still gets the text alone unless it also sets `parts: true`.
 */
export interface PromptFuelSource extends FuelSource {
  modelCall(options?: SourceCallOptions): ModelCall;
}

/** The value of the `fuel.source` setting that tries the app's sources in order, then the key. */
export const AUTO_FUEL = 'auto';
/** The value of the `fuel.source` setting (and the pick id) for the person's own key. */
export const KEY_FUEL = 'key';

/** Which fuel a call made now would use, and what was looked at to decide. */
export interface FuelPick {
  /** `'key'`, or a source's id. */
  id: string;
  /** The picked one's status: ready, or why not. */
  status: FuelStatus;
  /** Every fuel looked at, in order (sources, then the key). */
  tried: readonly { id: string; status: FuelStatus }[];
  /** The source picked, when it is not the key. */
  source?: FuelSource;
}

/** The person's own key as a status: ready when one is set for the chosen service, not answering when it cannot be read. */
async function keyStatus(settings: ByokSettings, messages?: MessagesInput): Promise<FuelStatus> {
  const values = await settings.values();
  const service = values['text.service'];
  const name = serviceInfo(service, settings.catalog ?? CATALOG).name;
  const label = say(resolveMessages(messages), 'fuel.key_label', { name });
  try {
    return (await settings.revealKey(service)) ? { ready: true, label, unit: 'usd' } : { ready: false, label, code: 'no_key' };
  } catch {
    return { ready: false, label, code: 'no_source' };
  }
}

export interface PickFuelOptions {
  signal?: AbortSignal;
  /** Ask every source again, whatever it answered lately. */
  fresh?: boolean;
  messages?: MessagesInput;
  /** How long to wait for one source (default: `PICK_TIMEOUT_MS`). */
  timeoutMs?: number;
}

/** How long `pickFuel` waits for one source's probe before counting it as not answering. */
export const PICK_TIMEOUT_MS = 3000;

/** Fuel ids must be unique, short, and not 'auto' or 'key', which the setting uses itself. */
export function checkFuelIds(fuel: readonly { id: string }[]): void {
  const seen = new Set<string>();
  for (const { id } of fuel) {
    if (typeof id !== 'string' || !/^[\w.-]{1,64}$/.test(id) || id === AUTO_FUEL || id === KEY_FUEL || seen.has(id)) {
      throw new Error(`byok: a fuel source's id must be unique, 1-64 letters, digits, '.', '-' or '_', and not 'auto' or 'key' (got "${String(id)}")`);
    }
    seen.add(id);
  }
}

/** The values `fuel.source` may hold for these sources. */
export const fuelChoices = (fuel: readonly { id: string }[]): string[] => [AUTO_FUEL, ...fuel.map((f) => f.id), KEY_FUEL];

/**
 * Which fuel a call made now would use. Never throws for a fuel, and never waits longer than
 * `timeoutMs` for a source (a probe that throws, or does not answer in time, counts as not
 * answering). It rejects only when the settings cannot be read, the person's choice being unknown
 * then: a `ModelCallError` (`no_source`) in byok's words, or an `AbortError` for a cancelled read.
 *
 * - The setting `fuel.source` names a source: that one only. Not ready is not ready; it never
 *   falls back to something that costs money.
 * - `'key'`, or no sources offered: the key, without asking any source.
 * - `'auto'` (the default) or an id the app no longer offers: the sources are asked all at once,
 *   and the first ready one in the app's order is picked as soon as it is known; else the key.
 *
 * Pass the pick to `makeModelCall(settings, { pick })` to call with the fuel the page showed.
 */
export async function pickFuel(settings: ByokSettings, options: PickFuelOptions = {}): Promise<FuelPick> {
  return readSettings(options.messages, () => pick(settings, options));
}

/** `pickFuel`, a failed read of the settings as the settings said it. */
async function pick(settings: ByokSettings, { signal, fresh, messages, timeoutMs = PICK_TIMEOUT_MS }: PickFuelOptions): Promise<FuelPick> {
  const sources = settings.fuel ?? [];
  const choice = (await settings.values())['fuel.source'] ?? AUTO_FUEL;
  const probe = (source: FuelSource): Promise<FuelStatus> => {
    const down: FuelStatus = { ready: false, label: source.id, code: 'no_source' };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<FuelStatus>((resolve) => (timer = setTimeout(() => resolve(down), timeoutMs)));
    const asked = Promise.resolve()
      .then(() => source.probe({ signal, fresh }))
      .catch(() => down);
    return Promise.race([asked, late]).finally(() => clearTimeout(timer));
  };
  const key = async (tried: FuelPick['tried']): Promise<FuelPick> => {
    const status = await keyStatus(settings, messages);
    return { id: KEY_FUEL, status, tried: [...tried, { id: KEY_FUEL, status }] };
  };
  if (choice === KEY_FUEL || !sources.length) return key([]);
  const chosen = sources.find((s) => s.id === choice);
  if (chosen) {
    const status = await probe(chosen);
    return { id: chosen.id, status, tried: [{ id: chosen.id, status }], source: chosen };
  }
  const asked = sources.map(probe); // all at once
  const tried: { id: string; status: FuelStatus }[] = [];
  for (const [i, source] of sources.entries()) {
    const status = await asked[i]!; // in the app's order: the first ready one wins
    tried.push({ id: source.id, status });
    if (status.ready) return { id: source.id, status, tried, source };
  }
  return key(tried);
}

/**
 * The window of a plan that is closest to its limit, or undefined when none is known: the one to
 * show, and the one that stops calls first.
 */
export function mostUsedWindow(allowance?: FuelAllowance): FuelWindow | undefined {
  return allowance?.windows.reduce<FuelWindow | undefined>((top, w) => (!top || w.used > top.used ? w : top), undefined);
}

/**
 * The words for the windows byok knows by name: a plan's rolling windows (`seven_day`,
 * `five_hour`) and the calendar periods a wallet's caps use (`hour`, `day`, `week`, `month`).
 */
const WINDOW_WORDS: Record<string, 'fuel.window.week' | 'fuel.window.five_hours' | 'fuel.window.hour' | 'fuel.window.day' | 'fuel.window.month'> = {
  seven_day: 'fuel.window.week',
  five_hour: 'fuel.window.five_hours',
  hour: 'fuel.window.hour',
  day: 'fuel.window.day',
  week: 'fuel.window.week',
  month: 'fuel.window.month',
};

/** " · 42% of this week's allowance used", or '' when the status says nothing about it. */
function allowanceText(status: FuelStatus, words: ReturnType<typeof resolveMessages>): string {
  const top = status.ready ? mostUsedWindow(status.allowance) : undefined;
  if (!top) return '';
  const named = WINDOW_WORDS[top.window];
  const window = named ? words[named] : say(words, 'fuel.window.other', { name: top.window.replace(/_/g, ' ') });
  return say(words, 'fuel.allowance', { percent: Math.round(top.used * 100), window });
}

/**
 * What a fuel's status means for the next call, without its label: "included, no extra spend",
 * "about $0.03", "about 3 credits (212 left)", "not answering"; with " · 42% of this week's
 * allowance used" when the endpoint says how much of a plan or a cap is used. `cost` is the estimate in the
 * fuel's unit (dollars for a key: `estimate(...).cost`), or null when unknown.
 */
export function fuelState(
  status: FuelStatus,
  { cost, messages, ...numbers }: { cost?: number | null; messages?: MessagesInput } & NumberOptions = {},
): string {
  const words = resolveMessages(messages);
  if (!status.ready) {
    if (status.code === 'no_key') return words['fuel.no_key'];
    if (status.code === 'no_credit') return words['fuel.no_credit'];
    return words['fuel.not_ready'];
  }
  const allowance = allowanceText(status, words);
  if (status.unit === 'none') return `${words['fuel.included']}${allowance}`;
  if (status.unit === 'credits') {
    const amount = cost == null ? words['cost.not_estimated'] : say(words, 'fuel.credits', { credits: Math.ceil(cost) });
    const left = status.balance == null ? '' : say(words, 'fuel.balance', { balance: Math.floor(status.balance) });
    return `${amount}${left}${allowance}`;
  }
  return `${formatCost(cost ?? null, messages, numbers)}${allowance}`;
}

/**
 * One line for the page about the fuel a call would use, before the person sends: "Team relay:
 * included, no extra spend", "Your Anthropic key: about $0.03". Takes `fuelState`'s options.
 */
export function fuelLine(pick: Pick<FuelPick, 'status'>, options: Parameters<typeof fuelState>[1] = {}): string {
  const words = resolveMessages(options.messages);
  return say(words, 'fuel.line', { label: pick.status.label, state: fuelState(pick.status, options) });
}
