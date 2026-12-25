/**
 * The services byok offers out of the box and the models each one lists: data only, no AI SDK, so
 * a settings page and an estimate load without it.
 *
 * Sources. Anthropic ids and prices: Anthropic's published API model list and prices, as read on
 * 2026-11-03. OpenAI prices: the Standard tier of OpenAI's published API prices
 * (https://developers.openai.com/api/docs/pricing), as read on 2026-12-12. OpenAI and Google ids: the model lists the
 * installed `@ai-sdk/openai` and `@ai-sdk/google` declare. No stated source gives Google's prices,
 * so those carry none and a page says "cost not estimated". A price that cannot be sourced stays
 * null, never 0.
 *
 * Every listed model reads images (`vision: true`): each service's model documentation says so for
 * these families.
 *
 * Keeping it current: verify ids against each service's own model-list API before adding one, and
 * never persist an alias as a default.
 * An app that needs a different list passes its own catalog; this one is only the default.
 */
import type { Catalog, ModelChoice, ServiceId, ServiceInfo } from './types';

const ANTHROPIC_PRICE_SOURCE = "Anthropic's published API prices, read 2026-11-03";
const OPENAI_PRICE_SOURCE =
  "OpenAI's published API prices (Standard tier, https://developers.openai.com/api/docs/pricing), read 2026-12-12";

export const ANTHROPIC: ServiceInfo = {
  id: 'anthropic',
  name: 'Anthropic',
  keyUrl: 'https://console.anthropic.com/settings/keys',
  keyPlaceholder: 'sk-ant-...',
  models: [
    {
      id: 'claude-opus-5-5',
      label: 'Claude Opus 5.5',
      note: 'The most careful choice',
      price: { input_per_mtok: 4, output_per_mtok: 20, source: ANTHROPIC_PRICE_SOURCE },
      vision: true,
    },
    {
      id: 'claude-sonnet-5-5',
      label: 'Claude Sonnet 5.5',
      note: 'About half the cost of Opus',
      price: { input_per_mtok: 2, output_per_mtok: 10, source: ANTHROPIC_PRICE_SOURCE },
      vision: true,
    },
    {
      id: 'claude-haiku-5-5',
      label: 'Claude Haiku 5.5',
      note: 'Cheapest and fastest; may choose less well',
      price: { input_per_mtok: 0.1, output_per_mtok: 0.5, source: `${ANTHROPIC_PRICE_SOURCE} (prompts up to 100K tokens)` },
      vision: true,
    },
  ],
};

export const OPENAI: ServiceInfo = {
  id: 'openai',
  name: 'OpenAI',
  keyUrl: 'https://platform.openai.com/api-keys',
  keyPlaceholder: 'sk-...',
  models: [
    {
      id: 'gpt-5.5',
      label: 'GPT-5.5',
      note: 'Most capable of these',
      // a request of more than 272K input tokens is billed $10 in and $45 out: past that, in one
      // request, this undercounts (up to about 2x); the threshold is per request, never applied
      // to a run's total
      price: { input_per_mtok: 5, output_per_mtok: 30, source: `${OPENAI_PRICE_SOURCE} (prompts up to 272K tokens)` },
      vision: true,
    },
    {
      id: 'gpt-5.4-mini',
      label: 'GPT-5.4 mini',
      note: 'Cheaper and faster',
      price: { input_per_mtok: 0.75, output_per_mtok: 4.5, source: OPENAI_PRICE_SOURCE },
      vision: true,
    },
  ],
};

export const GOOGLE: ServiceInfo = {
  id: 'google',
  name: 'Google',
  keyUrl: 'https://aistudio.google.com/apikey',
  keyPlaceholder: 'AIza...',
  models: [
    { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', note: 'Fast, and cheaper', price: null, vision: true },
    { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (preview)', note: 'More capable; a preview', price: null, vision: true },
  ],
};

/**
 * The default catalog: every service byok can call, Anthropic first. Each service's default model
 * is its first, the most capable, which is also its most expensive (Opus for Anthropic): pass a
 * catalog that lists a cheaper model first to change that.
 */
export const CATALOG: Catalog = { anthropic: ANTHROPIC, openai: OPENAI, google: GOOGLE };

/** The models of a service that read images (`vision: true`), in its order. */
export function visionModels(service: ServiceId, catalog: Catalog = CATALOG): ModelChoice[] {
  return serviceInfo(service, catalog).models.filter((m) => m.vision === true);
}

/** The ids a catalog offers, in its order. */
export const servicesOf = (catalog: Catalog): ServiceId[] => Object.keys(catalog) as ServiceId[];

/** A service's entry; throws when the catalog does not offer it, naming a service byok knows. */
export function serviceInfo(service: ServiceId, catalog: Catalog = CATALOG): ServiceInfo {
  const info = Object.hasOwn(catalog, service) ? catalog[service] : undefined;
  if (!info) throw new Error(`byok: the catalog does not offer the service ${Object.hasOwn(CATALOG, service) ? `"${service}"` : 'that is asked for'}`);
  return info;
}

/** The start of the keys of the services byok knows (OpenAI and Anthropic `sk-`, Google `AIza`). */
const LOOKS_LIKE_A_KEY = /^(sk-|AIza)/;

/**
 * The model a setting names, or the service's default (its first) when it names none, one listed
 * under another service (a model id left over from another service is never sent), one that looks
 * like an API key (pasted in the wrong field), or one not in this service's list when the service
 * takes no custom ids. A custom id carries no price.
 */
export function modelChoice(service: ServiceId, model: string, catalog: Catalog = CATALOG): ModelChoice {
  const info = serviceInfo(service, catalog);
  const listed = info.models.find((m) => m.id === model);
  if (listed) return listed;
  const id = model.trim();
  const elsewhere = Object.values(catalog).some((s) => s && s.id !== service && s.models.some((m) => m.id === id));
  // an id that looks like an API key was pasted in the wrong field: it is never a model (it would
  // be echoed in an error, shown as an option and sent in the request)
  if (info.customModels && id && !elsewhere && !LOOKS_LIKE_A_KEY.test(id)) return { id, label: id, note: '', price: null }; // vision unknown: sent, and left to the service
  return info.models[0]!;
}
