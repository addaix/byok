/**
 * byok's settings: the schema a host mounts, its own store, and the host-section view. A key goes
 * to the secret backend only, never into the plain record, and reads of it are masked.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { adoptKeys, sectionKeys, ANTHROPIC, byokDefaults, byokSchema, CATALOG, createByokStore, fromSection, keyField, ModelCallError, modelChoice, OPENAI, serviceInfo } from '../src';
import { everythingIn, memoryStore } from './helpers';

const KEY = 'sk-ant-api03-SECRETSECRETSECRET-1234';

describe('byokSchema', () => {
  it('has, per capability, a service and a model, and one secret key per service of the catalog', () => {
    const schema = byokSchema();
    expect(Object.keys(schema.shape)).toEqual(['text.service', 'text.model', 'keys.anthropic', 'keys.openai', 'keys.google']);
    for (const id of ['anthropic', 'openai', 'google'] as const) {
      const meta = (schema.shape as Record<string, z.ZodType>)[keyField(id)]!.meta() as Record<string, unknown>;
      expect(meta.secret).toBe(true);
      expect(meta.service).toBe(id);
    }
    expect(byokDefaults()).toEqual({ 'text.service': 'anthropic', 'text.model': '' });
  });

  it('puts its titles and help in the words of the host, the English where the host says nothing', () => {
    const meta = (schema: ReturnType<typeof byokSchema>, key: string) => (schema.shape as Record<string, z.ZodType>)[key]!.meta() as Record<string, unknown>;
    const english = byokSchema();
    expect(meta(english, 'text.service').title).toBe('AI service');
    expect(meta(english, 'text.model').description).toBe("Empty means the service's default model.");
    expect(meta(english, 'keys.openai').title).toBe('Your OpenAI key');
    const danish = byokSchema({
      messages: { 'panel.service': 'AI-tjeneste', 'key.label': 'Din {name}-nøgle', 'schema.model_help': 'Tom betyder tjenestens standardmodel.' },
    });
    expect(meta(danish, 'text.service').title).toBe('AI-tjeneste');
    expect(meta(danish, 'text.model').title).toBe('Model'); // left out: stays English
    expect(meta(danish, 'text.model').description).toBe('Tom betyder tjenestens standardmodel.');
    expect(meta(danish, 'keys.openai').title).toBe('Din OpenAI-nøgle');
    expect(Object.keys(danish.shape)).toEqual(Object.keys(english.shape)); // the same fields and defaults
    expect(byokDefaults()).toEqual({ 'text.service': 'anthropic', 'text.model': '' });
  });

  it('follows the catalog: its services, its first service as the default', () => {
    const schema = byokSchema({ catalog: { openai: OPENAI } });
    expect(Object.keys(schema.shape)).toEqual(['text.service', 'text.model', 'keys.openai']);
    expect(byokDefaults({ catalog: { openai: OPENAI } })['text.service']).toBe('openai');
    expect(() => byokSchema({ catalog: {} })).toThrow(/offers no service/);
  });

  it('mounts in a host schema under a prefix, keeping each field and its meta (the zodal-dials mountSection shape)', () => {
    const mounted = Object.fromEntries(Object.entries(byokSchema().shape).map(([k, v]) => [`ai.${k}`, v]));
    const host = z.object({ theme: z.enum(['light', 'dark']).default('light'), ...mounted });
    const parsed = host.parse({}) as Record<string, unknown>;
    expect(parsed['ai.text.service']).toBe('anthropic');
    expect(((host.shape as Record<string, z.ZodType>)['ai.keys.openai']!.meta() as Record<string, unknown>).secret).toBe(true);
  });
});

describe('modelChoice', () => {
  it("is the named model, or the service's default when the id is empty or another service's", () => {
    expect(modelChoice('anthropic', 'claude-sonnet-5-5').id).toBe('claude-sonnet-5-5');
    expect(modelChoice('anthropic', '').id).toBe('claude-opus-5-5');
    expect(modelChoice('openai', 'claude-opus-5-5').id).toBe('gpt-5.5');
    expect(() => serviceInfo('google', { openai: OPENAI })).toThrow(/does not offer the service "google"/);
    expect(() => serviceInfo('constructor' as never)).toThrow(/does not offer the service that is asked for/);
    expect(Object.keys(CATALOG)).toEqual(['anthropic', 'openai', 'google']);
  });
});

describe('createByokStore', () => {
  it('works with nothing passed (its own store in this environment), starting from the defaults', async () => {
    const store = createByokStore({ config: memoryStore().config, secrets: memoryStore().secrets });
    const view = await store.load();
    expect(view.values).toEqual({ 'text.service': 'anthropic', 'text.model': '' });
    expect(view.keys.anthropic).toMatchObject({ isSet: false, masked: 'not set' });
  });

  it('says whether a choice was ever saved', async () => {
    const store = createByokStore({ config: memoryStore().config, secrets: memoryStore().secrets });
    expect(await store.hasSavedChoice()).toBe(false);
    await store.save({ 'text.service': 'openai' });
    expect(await store.hasSavedChoice()).toBe(true);
  });

  it('keeps a key in the secret backend only, and shows it masked', async () => {
    const { store, config, secretsProvider } = memoryStore();
    await store.save({ 'text.model': 'claude-sonnet-5-5' });
    const ref = await store.setKey('anthropic', KEY);
    expect(ref).toMatchObject({ isSet: true, masked: '•••• (set)' });
    expect(JSON.stringify(await config.getList({}))).not.toContain('SECRET');
    expect(JSON.stringify(await store.load())).not.toContain('SECRET');
    expect(JSON.stringify(await secretsProvider.getList({}))).toContain('SECRET'); // where it is, on purpose
    expect(await store.revealKey('anthropic')).toBe(KEY);
    expect(await store.revealKey('openai')).toBe('');
  });

  it('refuses a key, or a value the schema refuses, through save', async () => {
    const { store } = memoryStore();
    await expect(store.save({ 'keys.anthropic': KEY } as never)).rejects.toThrow(/saved with setKey/);
    await expect(store.save({ 'text.service': 'mistral' } as never)).rejects.toThrow();
    await expect(store.save({ colour: 'red' } as never)).rejects.toThrow(/not a setting: colour/);
  });

  it('forgets a key, and an empty key is a forget', async () => {
    const { store, secrets } = memoryStore();
    await store.setKey('anthropic', KEY);
    await store.setKey('openai', 'sk-other-SECRET');
    await store.forgetKey('anthropic');
    expect((await store.load()).keys.anthropic?.isSet).toBe(false);
    expect(await secrets.list()).toEqual(['keys.openai']);
    expect(await store.setKey('openai', '   ')).toMatchObject({ isSet: false });
    expect(await secrets.list()).toEqual([]);
    await store.forgetKey('google'); // nothing stored: no error
  });

  it('falls back to the default for a stored value that no longer fits the schema', async () => {
    const { store, config } = memoryStore();
    await config.create({ id: 'byok', values: { 'text.service': 'retired-service' as never, 'text.model': 'claude-haiku-5-5' } });
    expect(await store.values()).toEqual({ 'text.service': 'anthropic', 'text.model': 'claude-haiku-5-5' });
  });

  it('never lets a storage error carry the stored text', async () => {
    const failing = memoryStore().secretsProvider;
    failing.getOne = async () => {
      throw new Error(`corrupt: ${KEY}`);
    };
    failing.upsert = async () => {
      throw new Error(`disk full while writing ${KEY}`);
    };
    const { dataProviderSecretBackend } = await import('../src/store');
    const backend = dataProviderSecretBackend(failing);
    const error = await backend.set('keys.anthropic', KEY).catch((e: Error) => e);
    expect(String(error)).toMatch(/write `keys.anthropic` failed/);
    expect(String(error)).not.toContain('SECRET');
  });
});

describe('a store kept elsewhere, when a read fails', () => {
  const offline = async () => {
    throw new Error(`offline, last reply: ${KEY}`);
  };

  it('saves nothing over settings it could not read', async () => {
    const { store, config } = memoryStore();
    await store.save({ 'text.service': 'openai', 'text.model': 'gpt-5.4-mini' });
    const getOne = config.getOne;
    config.getOne = offline;
    // values: not the defaults, another service would be called; and never the storage's own words
    for (const read of [() => store.save({ 'text.model': '' }), () => store.values(), () => store.hasSavedChoice()]) {
      await expect(read()).rejects.toThrow(/^byok: the settings could not be read$/);
    }
    config.getOne = getOne;
    expect(await store.values()).toEqual({ 'text.service': 'openai', 'text.model': 'gpt-5.4-mini' });
  });

  it('says a save failed in its own words, whichever write the storage refused', async () => {
    for (const write of ['upsert', 'update', 'create'] as const) {
      const { store, config } = memoryStore();
      if (write !== 'create') await store.save({ 'text.service': 'openai' });
      if (write !== 'upsert') config.upsert = undefined;
      config[write] = offline;
      await expect(store.save({ 'text.model': '' })).rejects.toThrow(/^byok: the settings could not be saved$/);
    }
  });

  it('says a read failed when the list cannot tell either', async () => {
    const { store, config } = memoryStore();
    config.getOne = offline;
    expect(await store.values()).toEqual({ 'text.service': 'anthropic', 'text.model': '' }); // the list says: none
    const getList = config.getList;
    const unsure = [
      async () => ({ data: [], total: 1 }), // a page that does not hold the record
      offline,
      () => { throw new Error('not supported'); },
      async () => [] as never, // not the shape of a list
    ];
    for (const list of unsure) {
      config.getList = list;
      await expect(store.values()).rejects.toThrow('could not be read');
    }
    config.getList = getList;
  });

  it('takes a list that ignores the filter for what it holds', async () => {
    const { store, secrets, secretsProvider } = memoryStore();
    await store.setKey('openai', KEY);
    const all = secretsProvider.getList;
    secretsProvider.getList = () => all({});
    expect(await store.revealKey('anthropic')).toBe('');
    expect(await secrets.has('keys.openai')).toBe(true);
  });

  it('words the failures of a secret backend of the caller itself', async () => {
    const { config, secrets } = memoryStore();
    const store = createByokStore({ config, secrets: { ...secrets, get: offline, reveal: offline, set: offline, delete: offline } });
    const failures: Array<[() => Promise<unknown>, string]> = [
      [() => store.load(), 'read'],
      [() => store.revealKey('anthropic'), 'read'],
      [() => store.setKey('anthropic', KEY), 'write'],
      [() => store.setKey('anthropic', ''), 'delete'],
      [() => store.forgetKey('anthropic'), 'delete'],
    ];
    for (const [act, what] of failures) {
      await expect(act()).rejects.toThrow(new RegExp(`^byok secret backend: ${what} \`keys\\.anthropic\` failed$`));
    }
    // whatever it threw: an abort of the storage's own is no cancel by the person
    for (const thrown of [new DOMException(KEY, 'AbortError'), new ModelCallError('no_key', KEY), KEY]) {
      const throwing = createByokStore({ config, secrets: { ...secrets, reveal: () => Promise.reject(thrown) } });
      await expect(throwing.revealKey('anthropic')).rejects.toThrow(/^byok secret backend: read `keys\.anthropic` failed$/);
    }
  });

  it('answers with a ref of its own, whatever the secret backend of the caller returns', async () => {
    const { config, secrets } = memoryStore();
    const told = (isSet: boolean) => async () => ({ _tag: 'SecretRef' as const, key: KEY, isSet, masked: KEY, value: KEY });
    const chatty = { ...secrets, get: told(true), set: told(true) };
    const store = createByokStore({ config, secrets: chatty });
    const set = { _tag: 'SecretRef', isSet: true, masked: '•••• (set)' };
    expect(await store.setKey('anthropic', KEY)).toEqual({ ...set, key: 'keys.anthropic' });
    expect((await store.load()).keys.anthropic).toEqual({ ...set, key: 'keys.anthropic' });
    expect(await sectionKeys({ secrets: chatty, prefix: 'ai' }).setKey('openai', KEY)).toEqual({ ...set, key: 'ai.keys.openai' });
    // whether it is set is the backend's to say; one that says nothing has written what it was given
    const refused = createByokStore({ config, secrets: { ...secrets, get: told(false), set: told(false) } });
    expect((await refused.setKey('anthropic', KEY)).isSet).toBe(false);
    expect((await refused.load()).keys.anthropic).toMatchObject({ isSet: false, masked: 'not set' });
    const broken = async () => ({ get isSet(): boolean { throw new Error(KEY); } }) as never;
    const failing = createByokStore({ config, secrets: { ...secrets, get: broken, set: broken } });
    await expect(failing.setKey('anthropic', KEY)).rejects.toThrow(/^byok secret backend: write `keys\.anthropic` failed$/);
    await expect(failing.load()).rejects.toThrow(/^byok secret backend: read `keys\.anthropic` failed$/);
    const silent = async () => undefined as never;
    const quiet = createByokStore({ config, secrets: { ...secrets, get: silent, set: silent } });
    expect((await quiet.setKey('anthropic', KEY)).isSet).toBe(true);
    expect((await quiet.load()).keys.anthropic).toMatchObject({ isSet: false });
  });

  it('never takes an unreadable key for no key, nor says what the storage answered', async () => {
    const { store, secretsProvider } = memoryStore();
    await store.setKey('anthropic', KEY);
    const getOne = secretsProvider.getOne;
    secretsProvider.getOne = offline;
    const reads = [() => store.revealKey('anthropic'), () => store.load(), () => store.forgetKey('anthropic')];
    for (const read of reads) {
      const error = await read().then(
        () => undefined,
        (e: Error) => e,
      );
      expect(String(error)).toMatch(/read `keys.anthropic` failed/);
      expect(String(error)).not.toContain('SECRET');
    }
    // an older key is not put in the place of the one that could not be read
    const older = async () => 'sk-ant-older';
    await expect(adoptKeys({ from: older, into: store, services: ['anthropic'] })).rejects.toThrow(/read/);
    secretsProvider.getOne = getOne;
    expect(await store.revealKey('anthropic')).toBe(KEY);
  });
});

describe('fromSection (a host mounted byok under a prefix)', () => {
  it("reads the plain values from the host's effective values and the key from the host's backend under the prefix", async () => {
    const { secrets } = memoryStore();
    await secrets.set('ai.keys.openai', 'sk-proj-SECRET');
    const effective = () => ({ theme: 'dark', 'ai.text.service': 'openai', 'ai.text.model': 'gpt-5.4-mini', 'ai.keys.openai': { _tag: 'SecretRef' } });
    for (const prefix of ['ai', 'ai.', ' ai ']) {
      const settings = fromSection({ effective, secrets, prefix });
      expect(await settings.values()).toEqual({ 'text.service': 'openai', 'text.model': 'gpt-5.4-mini' });
      expect(await settings.revealKey('openai')).toBe('sk-proj-SECRET');
      expect(await settings.revealKey('anthropic')).toBe('');
    }
    expect(() => fromSection({ effective, secrets, prefix: '.' })).toThrow(/prefix/);
  });

  const refusing = (thrown: unknown) => () => Promise.reject(thrown);
  const without = async (read: Promise<unknown>) => expect(everythingIn(await read.catch((e: unknown) => e))).not.toContain('SECRET');
  const failures = [new Error(`offline, last reply: ${KEY}`), KEY, new TypeError(KEY)];

  it('says in its own words that a read failed', async () => {
    for (const thrown of failures) {
      const settings = fromSection({ effective: refusing(thrown), secrets: { reveal: refusing(thrown) }, prefix: 'ai' });
      await expect(settings.revealKey('anthropic')).rejects.toThrow(/^byok secret backend: read `ai\.keys\.anthropic` failed$/);
      await expect(settings.values()).rejects.toThrow(/^byok: the settings could not be read$/);
      await without(settings.revealKey('anthropic'));
      await without(settings.values());
    }
    const unreadable = () => ({ get 'ai.text.service'() { throw new Error(KEY); } });
    await expect(fromSection({ effective: unreadable, secrets: { reveal: async () => KEY }, prefix: 'ai' }).values()).rejects.toThrow(/^byok: the settings/);
    const atOnce = () => {
      throw new Error(KEY); // not a promise: the call itself
    };
    const settings = fromSection({ effective: atOnce, secrets: { reveal: atOnce }, prefix: 'ai' });
    await expect(settings.revealKey('anthropic')).rejects.toThrow(/^byok secret backend: read/);
    await expect(settings.values()).rejects.toThrow(/^byok: the settings could not be read$/);
  });

  it("keeps the kind of a cancel, and a ModelCallError itself, from the host's read", async () => {
    const noKey = new ModelCallError('no_key', 'none here');
    const cancelled = new DOMException(KEY, 'AbortError');
    for (const [thrown, wanted] of [[noKey, noKey], [cancelled, { name: 'AbortError', message: 'The call was cancelled.' }]] as const) {
      const settings = fromSection({ effective: refusing(thrown), secrets: { reveal: refusing(thrown) }, prefix: 'ai' });
      for (const read of [() => settings.values(), () => settings.revealKey('anthropic')]) {
        if (wanted === noKey) await expect(read()).rejects.toBe(noKey);
        else await expect(read()).rejects.toMatchObject(wanted);
      }
    }
  });
});

describe('moving keys, when a storage fails', () => {
  it('says so in its own words for an `into` and a `from` of the caller', async () => {
    const refuse = () => Promise.reject(new Error(`PUT /vault ${KEY}`));
    const into = { revealKey: async () => '', setKey: refuse };
    const from = async () => KEY;
    const moves: Array<[Parameters<typeof adoptKeys>[0], RegExp]> = [
      [{ from, into, services: ['openai'] }, /^byok secret backend: write `keys\.openai` failed$/],
      [{ from, into: { ...into, revealKey: refuse }, services: ['openai'] }, /^byok secret backend: read `keys\.openai` failed$/],
      [{ from: refuse, into, services: ['openai'] }, /^byok: the older `keys\.openai` could not be read$/],
    ];
    for (const [move, words] of moves) {
      const error = await adoptKeys(move).catch((e: unknown) => e);
      expect((error as Error).message).toMatch(words);
      expect(everythingIn(error)).not.toContain('SECRET');
    }
    const cancelled = () => Promise.reject(new DOMException(KEY, 'AbortError'));
    await expect(adoptKeys({ from: cancelled, into, services: ['openai'] })).rejects.toMatchObject({ name: 'AbortError', message: 'The call was cancelled.' });
    const noKey = new ModelCallError('no_key', 'none here');
    await expect(adoptKeys({ from: () => Promise.reject(noKey), into, services: ['openai'] })).rejects.toBe(noKey);
    expect(await adoptKeys({ from: async () => ({ masked: 'x' }) as never, into, services: ['openai'] })).toEqual([]); // not a key
  });

  it('names the key and the act, whichever side failed', async () => {
    const refuse = () => Promise.reject(new Error(`last reply: ${KEY}`));
    const host = memoryStore().secrets;
    const old = async () => KEY;
    const move = (from: () => Promise<string>, broken: object = {}) =>
      adoptKeys({ from, into: sectionKeys({ secrets: { ...host, ...broken }, prefix: 'ai' }), services: ['anthropic'] });
    await expect(move(old, { reveal: refuse })).rejects.toThrow(/^byok secret backend: read `ai\.keys\.anthropic` failed$/);
    await expect(move(old, { set: refuse })).rejects.toThrow(/^byok secret backend: write `ai\.keys\.anthropic` failed$/);
    await expect(move(refuse)).rejects.toThrow(/^byok: the older `keys\.anthropic` could not be read$/);
    const forgetting = sectionKeys({ secrets: { ...host, delete: refuse }, prefix: 'ai' });
    await expect(forgetting.setKey('anthropic', '')).rejects.toThrow(/^byok secret backend: delete `ai\.keys\.anthropic` failed$/);
    expect(await host.list()).toEqual([]); // nothing was moved
  });
});

describe('namespace, custom models and moving keys', () => {
  it('keeps apps apart when they pass their own namespace', async () => {
    const storage = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    };
    try {
      const a = createByokStore({ namespace: 'app-a' });
      const shared = createByokStore();
      await a.setKey('anthropic', KEY);
      expect(await shared.revealKey('anthropic')).toBe('');
      expect([...storage.keys()].sort()).toEqual(['app-a:secrets']);
      expect(a.where).toMatch(/Kept in this browser/);
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it("sends a custom model id only for a service that takes them, never another service's id", () => {
    const catalog = { anthropic: ANTHROPIC, openai: { ...OPENAI, customModels: true } };
    expect(modelChoice('openai', 'gpt-5.6-terra', catalog)).toMatchObject({ id: 'gpt-5.6-terra', price: null });
    expect(modelChoice('openai', 'claude-opus-5-5', catalog).id).toBe('gpt-5.5');
    expect(modelChoice('anthropic', 'claude-typo', catalog).id).toBe('claude-opus-5-5');
  });

  it('a store carries its catalog, so a call reads the same list the page showed', () => {
    const catalog = { openai: OPENAI };
    expect(createByokStore({ catalog, config: memoryStore().config, secrets: memoryStore().secrets }).catalog).toBe(catalog);
  });

  it('adopts keys from older storage without overwriting a key already set', async () => {
    const { store } = memoryStore();
    await store.setKey('openai', 'sk-NEW-SECRET');
    const old: Record<string, string> = { anthropic: KEY, openai: 'sk-OLD-SECRET' };
    const adopted = await adoptKeys({ from: async (s) => old[s], into: store, services: ['anthropic', 'openai', 'google'] });
    expect(adopted).toEqual(['anthropic']);
    expect(await store.revealKey('anthropic')).toBe(KEY);
    expect(await store.revealKey('openai')).toBe('sk-NEW-SECRET');
  });

  it('moves keys from the own store into a host section without building ids by hand', async () => {
    const own = memoryStore();
    await own.store.setKey('anthropic', KEY);
    const host = memoryStore().secrets;
    const into = sectionKeys({ secrets: host, prefix: 'ai.' });
    expect(await adoptKeys({ from: (s) => own.store.revealKey(s), into, services: ['anthropic', 'openai'] })).toEqual(['anthropic']);
    expect(await host.reveal('ai.keys.anthropic')).toBe(KEY);
    const settings = fromSection({ effective: () => ({}), secrets: host, prefix: 'ai' });
    expect(await settings.revealKey('anthropic')).toBe(KEY);
  });
});
