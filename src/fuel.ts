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
import { formatCost, type NumberOptions } from './estimate';
import { resolveMessages, say, type MessagesInput } from './messages';
import type { ByokSettings } from './store';
import type { ModelCall, ModelCallErrorCode } from './types';

/**
 * What a run is counted in: dollars, credits, or `'none'` when this call is funded by something
 * other than a per-call charge to the person (an operator's relay, a plan the person already has).
 */
export type FuelUnit = 'usd' | 'credits' | 'none';

/** Whether a fuel can answer now, and how the page should name it. */
export type FuelStatus =
  | { ready: true; label: string; unit: FuelUnit; balance?: number }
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
  /** Same contract as byok's call: the text, a `ModelCallError`, or an `AbortError`. */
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

/** The person's own key as a status: ready when one is set for the chosen service. */
async function keyStatus(settings: ByokSettings, messages?: MessagesInput): Promise<FuelStatus> {
  const values = await settings.values();
  const service = values['text.service'];
  const name = serviceInfo(service, settings.catalog ?? CATALOG).name;
  const label = say(resolveMessages(messages), 'fuel.key_label', { name });
  return (await settings.revealKey(service)) ? { ready: true, label, unit: 'usd' } : { ready: false, label, code: 'no_key' };
}

/**
 * Which fuel a call made now would use. Never throws (a source's probe that throws counts as not
 * answering).
 *
 * - The setting `fuel.source` names a source: that one only. Not ready is not ready; it never
 *   falls back to something that costs money.
 * - `'key'`, or no sources offered: the key, without asking any source.
 * - `'auto'` (the default) or an id the app no longer offers: the sources are asked all at once,
 *   the first ready one in the app's order is picked; else the key.
 */
export async function pickFuel(settings: ByokSettings, { signal, fresh, messages }: { signal?: AbortSignal; fresh?: boolean; messages?: MessagesInput } = {}): Promise<FuelPick> {
  const sources = settings.fuel ?? [];
  const choice = (await settings.values())['fuel.source'] ?? AUTO_FUEL;
  const probe = async (source: FuelSource): Promise<FuelStatus> => {
    try {
      return await source.probe({ signal, fresh });
    } catch {
      return { ready: false, label: source.id, code: 'no_source' };
    }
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
  const statuses = await Promise.all(sources.map(probe));
  const tried = sources.map((s, i) => ({ id: s.id, status: statuses[i]! }));
  const first = sources.findIndex((_, i) => statuses[i]!.ready);
  if (first >= 0) return { id: sources[first]!.id, status: statuses[first]!, tried, source: sources[first] };
  return key(tried);
}

/**
 * What a fuel's status means for the next call, without its label: "included, no extra spend",
 * "about $0.03", "about 3 credits (212 left)", "not answering". `cost` is the estimate in the
 * fuel's unit (dollars for a key: `estimate(...).cost`), or null when unknown.
 */
export function fuelState(
  status: FuelStatus,
  { cost, messages, ...numbers }: { cost?: number | null; messages?: MessagesInput } & NumberOptions = {},
): string {
  const words = resolveMessages(messages);
  if (!status.ready) return words['fuel.not_ready'];
  if (status.unit === 'none') return words['fuel.included'];
  if (status.unit === 'credits') {
    const amount = cost == null ? words['cost.not_estimated'] : say(words, 'fuel.credits', { credits: Math.ceil(cost) });
    const left = status.balance == null ? '' : say(words, 'fuel.balance', { balance: Math.floor(status.balance) });
    return `${amount}${left}`;
  }
  return formatCost(cost ?? null, messages, numbers);
}

/**
 * One line for the page about the fuel a call would use, before the person sends: "Team relay:
 * included, no extra spend", "Your Anthropic key: about $0.03". Takes `fuelState`'s options.
 */
export function fuelLine(pick: Pick<FuelPick, 'status'>, options: Parameters<typeof fuelState>[1] = {}): string {
  const words = resolveMessages(options.messages);
  return say(words, 'fuel.line', { label: pick.status.label, state: fuelState(pick.status, options) });
}
