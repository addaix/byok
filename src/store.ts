/**
 * Where byok reads its settings: one seam, `ByokSettings`, and two wirings (neither changes
 * byok's code).
 *
 * - **Own** (the default): `createByokStore()`, byok's own store in this browser. Plain values in
 *   one record, keys in a secret backend, both behind zodal `DataProvider`s.
 * - **Host section**: the host mounts `byokSchema()` in its own zodal-dials settings under a prefix
 *   (`mountSection('ai', byokSchema())`) and hands byok its effective values:
 *   `fromSection({ effective: () => store.getState().effective, secrets, prefix: 'ai' })`.
 *
 * Moving keys between wirings (or from an app's older storage) is `adoptKeys`.
 *
 * What it protects. Keys never enter the plain settings record, a form value, a log, the address
 * or an error message, and reads give a masked `SecretRef`; the plaintext comes only from
 * `revealKey`, which a page uses only to build a call. What it does not protect against: anyone
 * with the unlocked device and browser profile, any script running on the page, and any other page
 * of the same site (origin) can read a key stored in this browser. Encrypting it in the same
 * storage would not change that.
 */
import type { DataProvider } from '@zodal/store';
import { createLocalStorageProvider } from '@zodal/store-localstorage';
import { CATALOG, servicesOf } from './catalog';
import { DEFAULT_MESSAGES } from './messages';
import { checkFuelIds, fuelChoices, type FuelSource } from './fuel';
import { byokDefaults, byokSchema, FUEL_FIELD, fuelChoiceSchema, keyField, PLAIN_FIELDS, type ByokPlainValues } from './schema';
import { isAbort, makeSecretRef, ModelCallError, type Catalog, type SecretBackend, type SecretRef, type ServiceId } from './types';

/** What byok reads: the plain choices, (for a call only) a service's key, and the services offered. */
export interface ByokSettings {
  /** The services and models these settings choose among. */
  readonly catalog: Catalog;
  /**
   * The AI fuel sources the app offers, tried before the person's own key (see `pickFuel`).
   * Absent or empty: the key only, byok as it always was.
   */
  readonly fuel?: readonly FuelSource[];
  /** Rejects when they cannot be read: the defaults would name another service than the person chose. */
  values(): Promise<ByokPlainValues>;
  /** The key itself, for building a call only; '' when none is set. Rejects when it cannot be read. */
  revealKey(service: ServiceId): Promise<string>;
}

/** What a settings page shows: the plain values, and for each service whether a key is set. */
export interface ByokView {
  values: ByokPlainValues;
  /** Masked: the key itself is never here. */
  keys: Partial<Record<ServiceId, SecretRef>>;
}

/** byok's own store: the reads, and the writes its settings page makes. */
export interface ByokStore extends ByokSettings {
  /**
   * Where the keys are kept, as a page should tell the person, or undefined when the store does
   * not know (a secret backend was passed without saying).
   */
  readonly where: string | undefined;
  load(): Promise<ByokView>;
  /**
   * Whether `save` has ever written a choice here. A consumer migrating from its own older storage
   * asks this so it never moves an older choice over a newer one, instead of reading byok's
   * storage key itself.
   */
  hasSavedChoice(): Promise<boolean>;
  /** Change plain values (never a key: those go through `setKey`). Refuses a value the schema refuses. */
  save(patch: Partial<ByokPlainValues>): Promise<void>;
  /** Store a key (trimmed); an empty one forgets it. */
  setKey(service: ServiceId, key: string): Promise<SecretRef>;
  forgetKey(service: ServiceId): Promise<void>;
}

/** One stored record of plain values. */
export interface ValuesRecord {
  id: string;
  values: Partial<ByokPlainValues>;
}

/** One stored secret. */
export interface SecretRecord {
  id: string;
  value: string;
}

/**
 * The default namespace of byok's own storage. Every app of one site (origin) that keeps the
 * default shares one choice of service and one set of keys, so a person sets a key once; pass an
 * app's own `namespace` to keep them apart.
 */
export const DEFAULT_NAMESPACE = 'byok';
const VALUES_ID = 'byok';

/** What the own store says about where keys are kept, when it keeps them in this browser. */
export const IN_THIS_BROWSER = DEFAULT_MESSAGES['store.in_this_browser'];

/**
 * One record, or undefined when none is stored; a failed read rejects. `getOne` rejects for both,
 * so after a rejection the list is asked whether the record is there.
 */
async function getOrUndefined<T extends { id: string }>(provider: DataProvider<T>, id: string): Promise<T | undefined> {
  try {
    return await provider.getOne(id);
  } catch (failure) {
    let missing = false;
    try {
      const { data, total } = await provider.getList({ filter: { field: 'id', operator: 'eq', value: id } });
      // For sure only when the whole list came back without it (a provider may ignore the filter).
      missing = !data.some((record) => record.id === id) && total <= data.length;
    } catch {
      // the list cannot tell: the first failure stands
    }
    if (missing) return undefined;
    throw failure;
  }
}

async function put<T extends { id: string }>(provider: DataProvider<T>, record: T): Promise<void> {
  if (provider.upsert) await provider.upsert(record);
  else if (await getOrUndefined(provider, record.id)) await provider.update(record.id, record);
  else await provider.create(record);
}

/** A secret backend's failure in byok's words: what failed and for which key, never why. */
class SecretBackendError extends Error {
  constructor(what: string, key?: string) {
    super(`byok secret backend: ${what}${key === undefined ? '' : ` \`${key}\``} failed`);
  }
}

/** `call`, its failure in byok's own words: the storage's may carry the stored text. */
async function guarded<R>(what: string, key: string | undefined, call: () => Promise<R>): Promise<R> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof SecretBackendError) throw error; // worded already
    throw new SecretBackendError(what, key);
  }
}

/**
 * A read by the host's own code, its failure as `failed` says it. A cancel stays a cancel (in byok's
 * words), and an error of byok's own passes, so a host can stop a call with a `ModelCallError`.
 */
async function hostRead<R>(read: () => R | Promise<R>, failed: () => Error): Promise<R> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ModelCallError || error instanceof SecretBackendError) throw error;
    if (isAbort(error)) throw new DOMException(DEFAULT_MESSAGES['call.cancelled'], 'AbortError');
    throw failed();
  }
}

/** byok's own ref of a key, from what a host's `get` or `set` returned: only its `isSet` is read. */
const ownRef = (key: string, given: SecretRef | undefined, whenUnsaid: boolean): SecretRef => makeSecretRef(key, Boolean(given?.isSet ?? whenUnsaid));

/** What reading, setting and forgetting a key needs of a secret backend, whoever wrote it, with its failures in byok's words. */
const inOwnWords = (secrets: Pick<SecretBackend, 'reveal' | 'set' | 'delete'>): Pick<SecretBackend, 'reveal' | 'set' | 'delete'> => ({
  reveal: (key) => guarded('read', key, () => secrets.reveal(key)),
  set: async (key, value) => ownRef(key, await guarded('write', key, () => secrets.set(key, value)), value !== ''),
  delete: (key) => guarded('delete', key, () => secrets.delete(key)),
});

/**
 * A `SecretBackend` over any zodal `DataProvider`. Not exported from `byok`: it is the same
 * contract as zodal-dials `providerSecretBackend` (same record ids, `secret:` + key, and `value`
 * field, so keys stored now are found after the switch), which replaces it once `@zodal/dials-core`
 * 0.2 is on npm (i2mint/zodal#23). A storage error is replaced by one naming only the key, since
 * the raw error may carry the stored text.
 */
export function dataProviderSecretBackend(provider: DataProvider<SecretRecord>, { namespace = 'secret:' } = {}): SecretBackend {
  const idOf = (key: string) => `${namespace}${key}`;
  const record = (key: string) => guarded('read', key, () => getOrUndefined(provider, idOf(key)));
  const read = async (key: string) => (await record(key))?.value || undefined;
  return {
    has: async (key) => (await read(key)) !== undefined,
    get: async (key) => makeSecretRef(key, (await read(key)) !== undefined),
    reveal: read,
    async set(key, value) {
      if (typeof value !== 'string') throw new Error(`byok: secret \`${key}\` must be a string`);
      await guarded('write', key, () => put(provider, { id: idOf(key), value }));
      return makeSecretRef(key, value !== '');
    },
    async delete(key) {
      if (await record(key)) await guarded('delete', key, () => provider.delete(idOf(key)));
    },
    list: () =>
      guarded('list', undefined, async () =>
        (await provider.getList({})).data.map((r) => r.id).filter((id) => id.startsWith(namespace)).map((id) => id.slice(namespace.length)),
      ),
  };
}

/** This browser's keys, on this device, under `<namespace>:secrets`. */
export const deviceSecretBackend = ({ namespace = DEFAULT_NAMESPACE }: { namespace?: string } = {}): SecretBackend =>
  dataProviderSecretBackend(createLocalStorageProvider<SecretRecord>({ storageKey: `${namespace}:secrets` }));

/** Not the storage's own words: they may quote what it holds. */
const unreadableSettings = () => new Error('byok: the settings could not be read');

/** The plain values in `raw` that the schema accepts; the rest fall back to their defaults. */
function plainValuesOf(raw: Record<string, unknown>, catalog: Catalog, fuel: readonly FuelSource[] = []): ByokPlainValues {
  const shape = byokSchema({ catalog }).shape as Record<string, { safeParse(v: unknown): { success: boolean; data?: unknown } }>;
  const values = { ...byokDefaults({ catalog }) } as Record<string, unknown>;
  for (const name of PLAIN_FIELDS) {
    const parsed = shape[name]!.safeParse(raw[name]);
    if (raw[name] !== undefined && parsed.success) values[name] = parsed.data;
  }
  // The fuel choice is kept only when the app offers fuel; an id it no longer offers reads as 'auto'.
  if (fuel.length) {
    const parsed = fuelChoiceSchema.safeParse(raw[FUEL_FIELD]);
    values[FUEL_FIELD] = parsed.success && fuelChoices(fuel).includes(parsed.data) ? parsed.data : 'auto';
  }
  return values as ByokPlainValues;
}

/**
 * byok's own store. By default both parts are in this browser: plain values under
 * `<namespace>:settings`, keys under `<namespace>:secrets`. Pass `config` (a zodal `DataProvider`)
 * and `secrets` (a `SecretBackend`) to keep them elsewhere, a server vault for instance, and then
 * `where` to say so to the person. A `config` keeps its records by `id`, and its `getList` (with its
 * `total`) tells a record that is missing from a read that failed. A failure of either is said in
 * byok's own words, since the storage's may quote what it holds.
 */
export function createByokStore({
  catalog = CATALOG,
  namespace = DEFAULT_NAMESPACE,
  config,
  secrets,
  where,
  fuel = [],
}: {
  catalog?: Catalog;
  namespace?: string;
  config?: DataProvider<ValuesRecord>;
  secrets?: SecretBackend;
  where?: string;
  /** The AI fuel sources the app offers, tried before the key (see `pickFuel`). Default: none. */
  fuel?: readonly FuelSource[];
} = {}): ByokStore {
  checkFuelIds(fuel);
  const plain = config ?? createLocalStorageProvider<ValuesRecord>({ storageKey: `${namespace}:settings` });
  const backend = secrets ?? deviceSecretBackend({ namespace });
  const keys = inOwnWords(backend);
  const schemaShape = byokSchema({ catalog }).shape as Record<string, { parse(v: unknown): unknown }>;
  const record = async () => {
    try {
      return await getOrUndefined(plain, VALUES_ID);
    } catch {
      throw unreadableSettings();
    }
  };
  const stored = async () => (await record())?.values ?? {};
  const values = async () => plainValuesOf(await stored(), catalog, fuel);
  return {
    catalog,
    fuel,
    where: where ?? (secrets ? undefined : IN_THIS_BROWSER),
    values,
    async revealKey(service) {
      const key = await keys.reveal(keyField(service));
      return typeof key === 'string' ? key : '';
    },
    async load() {
      const refs: ByokView['keys'] = {};
      for (const service of servicesOf(catalog)) {
        const id = keyField(service);
        refs[service] = ownRef(id, await guarded('read', id, () => backend.get(id)), false);
      }
      return { values: await values(), keys: refs };
    },
    async hasSavedChoice() {
      return (await record()) !== undefined;
    },
    async save(patch) {
      for (const [name, value] of Object.entries(patch)) {
        if (name === FUEL_FIELD) {
          if (!fuel.length || !fuelChoices(fuel).includes(fuelChoiceSchema.parse(value))) {
            throw new Error(`byok: the value of ${FUEL_FIELD} is not an AI fuel this app offers`);
          }
          continue;
        }
        if (!(PLAIN_FIELDS as readonly string[]).includes(name)) {
          throw new Error(name.startsWith('keys.') ? 'byok: a key is saved with setKey, never with the other settings' : `byok: not a setting: ${name}`);
        }
        schemaShape[name]!.parse(value); // refuse a value the schema refuses
      }
      const values = { ...(await stored()), ...patch };
      try {
        await put(plain, { id: VALUES_ID, values });
      } catch {
        throw new Error('byok: the settings could not be saved'); // nor here the storage's own words
      }
    },
    async setKey(service, key) {
      const trimmed = key.trim();
      if (!trimmed) {
        await keys.delete(keyField(service));
        return makeSecretRef(keyField(service), false);
      }
      return keys.set(keyField(service), trimmed);
    },
    forgetKey: (service) => keys.delete(keyField(service)),
  };
}

/** `'ai'`, `'ai.'` and `' ai '` are the same prefix. */
const normalPrefix = (prefix: string) => prefix.trim().replace(/\.+$/, '');

/**
 * byok's settings read from a host's settings, where the host mounted byok's schema under
 * `prefix` (the host-section wiring).
 *
 * `effective` returns the host's effective values, keyed as the host keys them (`ai.text.service`);
 * a zodal-dials store's `getState().effective` or a resolution's `effective` is exactly that.
 * `secrets` is the host's secret backend, where a mounted key lives under `<prefix>.keys.<service>`.
 * A failed read of either is said in byok's own words; a `ModelCallError` the host throws passes as it
 * is, and a cancel stays a cancel.
 */
export function fromSection({
  effective,
  secrets,
  prefix,
  catalog = CATALOG,
  fuel = [],
}: {
  effective: () => Record<string, unknown> | Promise<Record<string, unknown>>;
  secrets: Pick<SecretBackend, 'reveal'>;
  prefix: string;
  catalog?: Catalog;
  /** The AI fuel sources the app offers (mount `byokSchema({ fuel })` so the host's form has the choice). */
  fuel?: readonly FuelSource[];
}): ByokSettings {
  const p = normalPrefix(prefix);
  if (!p) throw new Error('byok fromSection: the prefix must be a non-empty string');
  checkFuelIds(fuel);
  return {
    catalog,
    fuel,
    async values() {
      const own = await hostRead(async () => {
        const host = await effective();
        return Object.fromEntries([...PLAIN_FIELDS, FUEL_FIELD].map((name) => [name, host[`${p}.${name}`]]));
      }, unreadableSettings);
      return plainValuesOf(own, catalog, fuel);
    },
    async revealKey(service) {
      const id = `${p}.${keyField(service)}`;
      const key = await hostRead(() => secrets.reveal(id), () => new SecretBackendError('read', id));
      return typeof key === 'string' ? key : '';
    },
  };
}

/**
 * The keys of a host section, read and written under `<prefix>.keys.<service>` in the host's
 * secret backend: the `into` (or `from`) of `adoptKeys` when keys move between byok's own store
 * and a host section, so no caller builds those ids by hand. Every failure of the backend is said in
 * byok's own words, a cancel of its own included, as in `createByokStore`.
 */
export function sectionKeys({ secrets, prefix }: { secrets: Pick<SecretBackend, 'reveal' | 'set' | 'delete'>; prefix: string }): Pick<ByokStore, 'revealKey' | 'setKey'> {
  const p = normalPrefix(prefix);
  if (!p) throw new Error('byok sectionKeys: the prefix must be a non-empty string');
  const id = (service: ServiceId) => `${p}.${keyField(service)}`;
  const keys = inOwnWords(secrets);
  return {
    async revealKey(service) {
      const key = await keys.reveal(id(service));
      return typeof key === 'string' ? key : '';
    },
    async setKey(service, key) {
      const trimmed = key.trim();
      if (!trimmed) {
        await keys.delete(id(service));
        return makeSecretRef(id(service), false);
      }
      return keys.set(id(service), trimmed);
    },
  };
}

/**
 * Copy keys into a store that does not have them yet, from another place (an app's older storage,
 * or byok's own store when moving to a host section). Returns the services whose key was adopted.
 * A key already in `into` is never overwritten. Removing the old copies is the caller's step,
 * once it has checked the new ones. A failure of either side names the key and never quotes it.
 */
export async function adoptKeys({
  from,
  into,
  services,
}: {
  /** The old key of a service, or undefined/'' when there is none. */
  from: (service: ServiceId) => Promise<string | undefined>;
  into: Pick<ByokStore, 'revealKey' | 'setKey'>;
  services: readonly ServiceId[];
}): Promise<ServiceId[]> {
  const adopted: ServiceId[] = [];
  for (const service of services) {
    const id = keyField(service);
    if (await guarded('read', id, () => into.revealKey(service))) continue;
    const found = await hostRead(() => from(service), () => new Error(`byok: the older \`${id}\` could not be read`));
    const old = typeof found === 'string' ? found.trim() : '';
    if (!old) continue;
    await guarded('write', id, () => into.setKey(service, old));
    adopted.push(service);
  }
  return adopted;
}
