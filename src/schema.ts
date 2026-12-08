/**
 * The settings byok owns: ONE Zod schema saying, per capability, which service does it and with
 * which model, plus one secret key per service. This is the single source of truth; a host app
 * mounts it into its own settings (zodal-dials `mountSection('ai', byokSchema())`) and never
 * copies it.
 *
 * Keys are flat and dotted, as zodal-dials wants (the dot is the grouping; the schema never nests),
 * and relative to byok: a host picks the prefix.
 *
 * - `text.service`, `text.model`: the `text` capability (a language model). A second capability
 *   (speech, voice, search) is an ADD: its own `<capability>.service` / `.model` keys.
 * - `keys.<service>`: the key for each service, shared by every capability that service serves.
 *   Marked `secret: true`, so zodal-dials routes it to a secret backend and only ever shows a
 *   masked `SecretRef`.
 *
 * Labels, help and order come from each field's `.meta()` (read by `@zodal/dials-ui`'s
 * `toSettingsForm`).
 */
import { z } from 'zod';
import { CATALOG, servicesOf } from './catalog';
import { checkFuelIds } from './fuel';
import { resolveMessages, say, type MessagesInput } from './messages';
import type { Catalog, ServiceId } from './types';

/** The setting key of a service's API key, relative to byok's section. */
export type KeyField = `keys.${ServiceId}`;
export const keyField = (service: ServiceId): KeyField => `keys.${service}`;

/** byok's settings, plain values and keys (a key is a string here; on a page it is a masked ref). */
export type ByokValues = { 'text.service': ServiceId; 'text.model': string } & Partial<Record<KeyField, string>>;

/**
 * The plain (non-secret) part: what a page shows and edits as values. `fuel.source` is the AI fuel
 * the person chose (`'auto'`, `'key'` or a source's id); it is there only when the app offers fuel
 * sources, and absent means `'auto'`.
 */
export type ByokPlainValues = Pick<ByokValues, 'text.service' | 'text.model'> & { 'fuel.source'?: string };

/** The setting that says which AI fuel pays (see `pickFuel`). */
export const FUEL_FIELD = 'fuel.source';
/** Longest fuel id accepted. */
export const MAX_FUEL_ID_LENGTH = 64;
/** A value of `fuel.source`: 'auto', 'key' or a source's id. */
export const fuelChoiceSchema = z.string().trim().min(1).max(MAX_FUEL_ID_LENGTH);

/** The names of the plain settings, in order. */
export const PLAIN_FIELDS = ['text.service', 'text.model'] as const;

/** Longest key accepted (real keys are about 100-200 characters). */
const MAX_KEY_LENGTH = 1000;

/**
 * byok's settings schema for a catalog (default: every service byok can call). The first service
 * of the catalog is the default one. `messages` (a partial record, merged over the English, the
 * same one the panel takes) puts the titles and help in the host's words; the service names and
 * models still come from the catalog, which the host passes translated.
 */
export function byokSchema({
  catalog = CATALOG,
  messages,
  fuel,
}: {
  catalog?: Catalog;
  messages?: MessagesInput;
  /**
   * The AI fuel sources the app offers (`{ id, label }`, e.g. from `settings.fuel`). Given and not
   * empty, the schema gains `fuel.source`, a choice among Automatic, them and the person's own key.
   */
  fuel?: readonly { id: string; label?: string }[];
} = {}) {
  const words = resolveMessages(messages);
  const services = servicesOf(catalog);
  if (!services.length) throw new Error('byok: the catalog offers no service');
  const enumLabels = Object.fromEntries(services.map((id) => [id, catalog[id]!.name]));
  const keyFields = Object.fromEntries(
    services.map((id, i) => [
      keyField(id),
      z
        .string()
        .max(MAX_KEY_LENGTH)
        .default('')
        .meta({ secret: true, title: say(words, 'key.label', { name: catalog[id]!.name }), order: 20 + i, facets: ['keys'], service: id }),
    ]),
  );
  if (fuel?.length) checkFuelIds(fuel);
  const fuelField = fuel?.length
    ? {
        [FUEL_FIELD]: z
          .enum(['auto', ...fuel.map((f) => f.id), 'key'] as [string, ...string[]])
          .default('auto')
          .meta({
            title: words['fuel.title'],
            description: words['fuel.help'],
            enumLabels: { auto: words['fuel.auto'], ...Object.fromEntries(fuel.map((f) => [f.id, f.label ?? f.id])), key: words['fuel.key'] },
            order: 5,
            facets: ['fuel'],
          }),
      }
    : {};
  return z.object({
    ...fuelField,
    'text.service': z
      .enum(services as [ServiceId, ...ServiceId[]])
      .default(services[0]!)
      .meta({ title: words['panel.service'], enumLabels, order: 10, facets: ['text'] }),
    'text.model': z
      .string()
      .max(200)
      .default('')
      .meta({ title: words['panel.model'], description: words['schema.model_help'], order: 11, facets: ['text'] }),
    ...keyFields,
  });
}

export type ByokSchema = ReturnType<typeof byokSchema>;

/** The plain values with every field at its default. */
export const byokDefaults = ({ catalog = CATALOG }: { catalog?: Catalog } = {}): ByokPlainValues => {
  const parsed = byokSchema({ catalog }).parse({}) as Record<string, unknown>;
  return { 'text.service': parsed['text.service'] as ServiceId, 'text.model': parsed['text.model'] as string };
};
