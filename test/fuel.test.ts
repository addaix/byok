/**
 * AI fuel: the picker, the endpoint client of the wire `fuel/1`, and `makeModelCall` choosing what
 * pays. Every endpoint here is a fake `fetch`; no network.
 */
import { createInMemoryProvider } from '@zodal/store';
import { describe, expect, it } from 'vitest';
import { makeModelCall, resolveModel } from '../src/call';
import { ModelCallError } from '../src/types';
import {
  byokSchema,
  CATALOG,
  createByokStore,
  endpointSource,
  FATAL_CODES,
  fromSection,
  fuelLine,
  mostUsedWindow,
  FUEL_WIRE,
  pickFuel,
  type FuelPick,
  type FuelSource,
  type FuelUsage,
  type SecretRecord,
  type ValuesRecord,
} from '../src';
import { dataProviderSecretBackend } from '../src/store';
import { anthropicReply, everythingIn, fakeTransport } from './helpers';

const KEY = 'sk-ant-api03-SECRETSECRETSECRET-1234';

/** A server-sent event stream of the given events. */
const sse = (...events: unknown[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n';
const textStream = (text: string, meta: Record<string, unknown> = {}, finishReason = 'stop') =>
  sse({ type: 'start' }, { type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: text.slice(0, 3) }, { type: 'text-delta', id: 't', delta: text.slice(3) }, { type: 'text-end', id: 't' }, { type: 'finish', finishReason, messageMetadata: meta });

interface Seen {
  url: string;
  method: string;
  body: unknown;
  credentials?: RequestCredentials;
}

/** A fake endpoint: `hello` is the hello's JSON (or a status), `complete` the stream (or a status and JSON). */
function fakeEndpoint({
  hello = { fuel: { wire: FUEL_WIRE, label: 'The helper', unit: 'none' } },
  helloStatus = 200,
  complete = () => ({ status: 200, stream: textStream('the answer', { model: 'm1', usage: { inputTokens: 40, outputTokens: 5 }, cost: 0.002 }) }),
}: {
  hello?: unknown;
  helloStatus?: number;
  complete?: (body: Record<string, unknown>) => { status: number; stream?: string; json?: unknown } | Error;
} = {}) {
  const seen: Seen[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    seen.push({ url, method: init?.method ?? 'GET', body, credentials: init?.credentials });
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (url.endsWith('/hello')) {
      if (hello instanceof Error) throw hello;
      return new Response(JSON.stringify(hello), { status: helloStatus, headers: { 'content-type': 'application/json' } });
    }
    const answer = complete(body);
    if (answer instanceof Error) throw answer;
    if (answer.stream !== undefined) return new Response(answer.stream, { status: answer.status, headers: { 'content-type': 'text/event-stream' } });
    return new Response(JSON.stringify(answer.json ?? {}), { status: answer.status, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch, seen };
}

function storeWith(fuel: readonly FuelSource[]) {
  const config = createInMemoryProvider<ValuesRecord>([]);
  const secrets = dataProviderSecretBackend(createInMemoryProvider<SecretRecord>([]));
  return createByokStore({ config, secrets, fuel });
}

describe('endpointSource', () => {
  it('is ready when the hello speaks fuel/1, with its label and unit, and remembers the answer', async () => {
    const ep = fakeEndpoint();
    const source = endpointSource({ url: 'http://localhost:8080/fuel/', id: 'helper', fetch: ep.fetch });
    expect(await source.probe()).toEqual({ ready: true, label: 'The helper', unit: 'none' });
    await source.probe();
    expect(ep.seen.map((s) => s.url)).toEqual(['http://localhost:8080/fuel/hello']); // one hello, then remembered
    await source.probe({ fresh: true });
    expect(ep.seen).toHaveLength(2);
  });

  it('is not answering when the hello fails, refuses, or speaks another wire', async () => {
    for (const ep of [fakeEndpoint({ hello: new TypeError('Failed to fetch') }), fakeEndpoint({ helloStatus: 403 }), fakeEndpoint({ hello: { fuel: { wire: 'other/9' } } }), fakeEndpoint({ hello: {} })]) {
      const status = await endpointSource({ url: '/fuel', id: 'h', label: 'Helper', fetch: ep.fetch }).probe();
      expect(status).toEqual({ ready: false, label: 'Helper', code: 'no_source' });
    }
  });

  it('says no_credit when a credits endpoint has no balance left', async () => {
    const ep = fakeEndpoint({ hello: { fuel: { wire: FUEL_WIRE, label: 'Credits', unit: 'credits', balance: 0 } } });
    expect(await endpointSource({ url: '/fuel', fetch: ep.fetch }).probe()).toMatchObject({ ready: false, code: 'no_credit' });
  });

  it('posts the prompt, joins the streamed text, and reports usage with the fuel that answered', async () => {
    const ep = fakeEndpoint();
    const source = endpointSource({ url: '/api/app/fuel', id: 'helper', fetch: ep.fetch });
    await source.probe();
    const usage: FuelUsage[] = [];
    const call = source.modelCall({ model: 'claude-sonnet-5-5', system: 'Be brief.', maxOutputTokens: () => 99, onUsage: (u) => usage.push(u) });
    expect(await call('What is on the table?')).toBe('the answer');
    const post = ep.seen.at(-1)!;
    expect(post).toMatchObject({ url: '/api/app/fuel/complete', method: 'POST', credentials: 'same-origin' });
    expect(post.body).toEqual({ wire: FUEL_WIRE, prompt: 'What is on the table?', system: 'Be brief.', model: 'claude-sonnet-5-5', maxOutputTokens: 99 });
    expect(usage).toEqual([{ inputTokens: 40, outputTokens: 5, cost: 0.002, unit: 'none', fuel: 'helper', model: 'm1' }]);
  });

  it('reports the unit of the last hello on every call, also after one that failed', async () => {
    let calls = 0;
    const ep = fakeEndpoint({
      complete: () => (++calls === 1 ? { status: 429, json: {} } : { status: 200, stream: textStream('the answer', { cost: 0.002 }) }),
    });
    const source = endpointSource({ url: '/fuel', fetch: ep.fetch });
    await source.probe();
    const usage: FuelUsage[] = [];
    const call = source.modelCall({ onUsage: (u) => usage.push(u) });
    await expect(call('one')).rejects.toMatchObject({ code: 'rate_limit' });
    await call('two');
    await call('three');
    expect(usage.map((u) => u.unit)).toEqual(['none', 'none']);
  });

  it('keeps the unit of the newest hello, whatever a cancelled older one says later', async () => {
    let answerOld!: () => void;
    const hello = (unit: string) => new Response(JSON.stringify({ fuel: { wire: FUEL_WIRE, label: 'H', unit } }));
    let hellos = 0;
    let calls = 0;
    const fetch = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/hello')) {
        return ++hellos === 1 ? new Promise<Response>((resolve) => (answerOld = () => resolve(hello('credits')))) : hello('none');
      }
      return ++calls === 1 ? new Response('{}', { status: 429 }) : new Response(textStream('the answer'));
    }) as typeof globalThis.fetch;
    const source = endpointSource({ url: '/fuel', fetch });
    const controller = new AbortController();
    const old = source.probe({ signal: controller.signal });
    controller.abort();
    await source.probe();
    answerOld();
    await old;
    const usage: FuelUsage[] = [];
    const call = source.modelCall({ onUsage: (u) => usage.push(u) });
    await expect(call('one')).rejects.toMatchObject({ code: 'rate_limit' });
    await call('two');
    expect(usage[0]!.unit).toBe('none');
  });

  /** An endpoint whose hellos are answered by hand, in any order, and whose first call fails. */
  function handAnswered() {
    const answers: Array<(fuel: Record<string, unknown> | number) => void> = [];
    let calls = 0;
    const fetch = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/hello')) {
        return new Promise<Response>((resolve) =>
          answers.push((fuel) => resolve(typeof fuel === 'number' ? new Response('{}', { status: fuel }) : new Response(JSON.stringify({ fuel: { wire: FUEL_WIRE, ...fuel } })))),
        );
      }
      return ++calls === 1 ? new Response('{}', { status: 429 }) : new Response(textStream('the answer'));
    }) as typeof globalThis.fetch;
    const usage: FuelUsage[] = [];
    const source = endpointSource({ url: '/fuel', fetch });
    return { source, answers, usage, call: source.modelCall({ onUsage: (u) => usage.push(u) }) };
  }

  it('takes the unit of a hello that says there is no credit left', async () => {
    const { source, answers, usage, call } = handAnswered();
    for (const fuel of [{ unit: 'none' }, { unit: 'credits', balance: 0 }]) {
      const asked = source.probe({ fresh: true });
      answers.at(-1)!(fuel);
      await asked;
    }
    await expect(call('one')).rejects.toMatchObject({ code: 'rate_limit' });
    await call('two');
    expect(usage[0]!.unit).toBe('credits');
  });

  it('ignores an older hello that lands after a newer one', async () => {
    for (const late of [{ label: 'Old', unit: 'credits' }, 503]) {
      const { source, answers, usage, call } = handAnswered();
      const older = source.probe({ signal: new AbortController().signal });
      const newer = source.probe();
      answers[1]!({ label: 'New', unit: 'none' });
      const stands = await newer;
      answers[0]!(late);
      await older;
      expect(await source.probe()).toBe(stands); // remembered: not asked again
      expect(answers).toHaveLength(2);
      const failed = (await call('one').catch((e: unknown) => e)) as Error;
      expect(failed.message).toContain('New');
      await call('two');
      expect(usage[0]!.unit).toBe('none');
    }
  });

  it('does not bring back an older hello after a newer one failed, but does after a cancelled one', async () => {
    for (const cancelled of [false, true]) {
      const { source, answers } = handAnswered();
      const controller = new AbortController();
      const older = source.probe();
      const newer = source.probe({ signal: controller.signal });
      if (cancelled) controller.abort();
      answers[1]!(503);
      expect(await newer).toMatchObject({ ready: false });
      answers[0]!({ unit: 'none' });
      await older;
      const next = source.probe();
      expect(answers).toHaveLength(cancelled ? 2 : 3); // 3: asked again
      answers[2]?.({ unit: 'none' });
      expect(await next).toMatchObject({ ready: true });
    }
  });

  it('keeps the unit an older hello said when the newer one failed', async () => {
    const { source, answers, usage, call } = handAnswered();
    const older = source.probe({ signal: new AbortController().signal });
    const newer = source.probe();
    answers[1]!(503);
    await newer;
    answers[0]!({ label: 'Team relay', unit: 'credits', balance: 5 });
    await older;
    await expect(call('one')).rejects.toThrow(/Team relay/);
    await call('two');
    expect(usage[0]!.unit).toBe('credits');
  });

  it('takes nothing from a cancelled hello, even one that is answered', async () => {
    for (const late of [{ unit: 'credits' }, 503]) {
      const { source, answers, usage, call } = handAnswered();
      const first = source.probe();
      answers[0]!({ unit: 'none' });
      const stands = await first;
      const controller = new AbortController();
      const cancelled = source.probe({ fresh: true, signal: controller.signal });
      controller.abort();
      answers[1]!(late);
      await cancelled;
      const next = source.probe();
      expect(answers).toHaveLength(2); // remembered: not asked again
      expect(await next).toBe(stands);
      await expect(call('one')).rejects.toMatchObject({ code: 'rate_limit' });
      await call('two');
      expect(usage[0]!.unit).toBe('none');
    }
  });

  it('takes the unit of a hello that a failed call overtook', async () => {
    let answer!: () => void;
    const hello = (unit: string) => new Response(JSON.stringify({ fuel: { wire: FUEL_WIRE, label: 'H', unit } }));
    let hellos = 0;
    let calls = 0;
    const fetch = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/hello')) {
        return ++hellos === 1 ? hello('none') : new Promise<Response>((resolve) => (answer = () => resolve(hello('credits'))));
      }
      return ++calls === 1 ? new Response('{}', { status: 429 }) : new Response(textStream('the answer'));
    }) as typeof globalThis.fetch;
    const source = endpointSource({ url: '/fuel', fetch });
    await source.probe();
    const usage: FuelUsage[] = [];
    const call = source.modelCall({ onUsage: (u) => usage.push(u) });
    const asked = source.probe({ fresh: true });
    await expect(call('one')).rejects.toMatchObject({ code: 'rate_limit' });
    answer();
    await asked;
    await call('two');
    expect(usage[0]!.unit).toBe('credits');
  });

  it('turns every failure into a plain sentence with byok codes, never the endpoint\'s own words', async () => {
    const cases: Array<[NonNullable<NonNullable<Parameters<typeof fakeEndpoint>[0]>['complete']>, string]> = [
      [() => ({ status: 200, stream: sse({ type: 'start' }, { type: 'error', errorText: 'secret internals sk-123', code: 'rate_limit' }) }), 'rate_limit'],
      [() => ({ status: 200, stream: sse({ type: 'error', errorText: 'boom' }) }), 'failed'],
      [() => ({ status: 429, json: { error: 'slow down' } }), 'rate_limit'],
      [() => ({ status: 403, json: { error: 'not an allowed page' } }), 'no_source'],
      [() => ({ status: 400, json: { error: 'x', code: 'model' } }), 'model'],
      [() => ({ status: 200, stream: textStream('half an answer', {}, 'length') }), 'cut_off'],
      [() => ({ status: 200, stream: sse({ type: 'text-delta', delta: 'no finish' }) }), 'network'],
      [() => new TypeError('Failed to fetch'), 'network'], // a dropped connection, not a dead endpoint
      [() => ({ status: 404, json: {} }), 'no_source'], // a wrong address
      [() => ({ status: 401, json: { error: 'x', code: 'bad_key' } }), 'no_source'], // no key to fix here
      [() => ({ status: 200, stream: 'data: {"type":"text-delta","delta":"The answer is "}\n\ndata: {not json\n\n' + sse({ type: 'finish', finishReason: 'stop' }) }), 'failed'],
    ];
    for (const [complete, code] of cases) {
      const source = endpointSource({ url: '/fuel', label: 'The helper', fetch: fakeEndpoint({ complete }).fetch });
      const error = await source.modelCall()('hi').then(
        () => undefined,
        (e: unknown) => e as Error & { code: string },
      );
      expect(error?.name).toBe('ModelCallError');
      expect(error?.code).toBe(code);
      expect(error?.message).toContain('The helper');
      expect(error?.message).not.toMatch(/secret|internals|slow down|allowed page|boom/);
    }
  });

  it('reads events the way server-sent events are written: data lines joined, CR line ends', async () => {
    const multi = 'data: {"type":"text-delta",\ndata: "delta":"two lines"}\n\n' + sse({ type: 'finish', finishReason: 'stop' });
    const cr = sse({ type: 'text-delta', delta: 'bare' }, { type: 'finish', finishReason: 'stop' }).replace(/\n/g, '\r');
    for (const [stream, text] of [[multi, 'two lines'], [cr, 'bare']] as const) {
      const source = endpointSource({ url: '/fuel', fetch: fakeEndpoint({ complete: () => ({ status: 200, stream }) }).fetch });
      expect(await source.modelCall()('hi')).toBe(text);
    }
  });

  it('closes the stream when it stops reading early, so the endpoint stops working', async () => {
    let cancelled = false;
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(encoder.encode(sse({ type: 'text-delta', delta: 'x' }, { type: 'error', code: 'busy' }).replace('data: [DONE]\n\n', '')));
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetch = (async (input: RequestInfo | URL) =>
      String(input).endsWith('/hello') ? new Response('{}') : new Response(body, { status: 200 })) as typeof globalThis.fetch;
    await expect(endpointSource({ url: '/fuel', fetch }).modelCall()('hi')).rejects.toMatchObject({ code: 'busy' });
    expect(cancelled).toBe(true);
  });

  it('never keeps a failed or cancelled hello, and shares one in flight', async () => {
    const ep = fakeEndpoint();
    const source = endpointSource({ url: '/fuel', fetch: ep.fetch });
    const controller = new AbortController();
    controller.abort();
    expect(await source.probe({ signal: controller.signal })).toMatchObject({ ready: false });
    expect(await source.probe()).toMatchObject({ ready: true }); // asked again, not the cancelled answer
    const fresh = endpointSource({ url: '/fuel', fetch: ep.fetch });
    const before = ep.seen.length;
    await Promise.all([fresh.probe(), fresh.probe(), fresh.probe()]);
    expect(ep.seen.length - before).toBe(1);
  });

  it("shortens an endpoint's label and drops its control characters, and names it in errors after a failure", async () => {
    const long = fakeEndpoint({
      hello: { fuel: { wire: FUEL_WIRE, label: 'Team\u0007 relay\n' + 'x'.repeat(80), unit: 'none' } },
      complete: () => ({ status: 503, json: {} }),
    });
    const source = endpointSource({ url: '/fuel', fetch: long.fetch });
    const status = await source.probe();
    expect(status.label.startsWith('Team relay x')).toBe(true);
    expect(status.label.length).toBeLessThanOrEqual(40);
    expect(status.label).not.toMatch(/[\u0000-\u001f]/);
    const error = (await source.modelCall()("hi").catch((e: unknown) => e)) as Error;
    expect(error.message).toContain('Team relay');
  });

  it('stays an AbortError when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const source = endpointSource({ url: '/fuel', fetch: fakeEndpoint().fetch });
    await expect(source.modelCall()('hi', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('pickFuel and makeModelCall', () => {
  const up = () => endpointSource({ url: '/up', id: 'helper', fetch: fakeEndpoint().fetch });
  const down = (id = 'helper') => endpointSource({ url: '/down', id, label: 'The helper', fetch: fakeEndpoint({ hello: new TypeError('Failed to fetch') }).fetch });

  it('without fuel, behaves exactly as before: the key', async () => {
    const store = storeWith([]);
    expect((await pickFuel(store)).id).toBe('key');
    expect(await store.values()).not.toHaveProperty('fuel.source');
  });

  it('on automatic, takes the first source that answers, else the key, and says what it tried', async () => {
    const store = storeWith([down('a'), up()]);
    await store.setKey('anthropic', KEY);
    const pick = await pickFuel(store);
    expect(pick.id).toBe('helper');
    expect(pick.tried.map((t) => [t.id, t.status.ready])).toEqual([['a', false], ['helper', true]]);
    const none = storeWith([down()]);
    await none.setKey('anthropic', KEY);
    expect(await pickFuel(none)).toMatchObject({ id: 'key', status: { ready: true, label: 'Your Anthropic key', unit: 'usd' } });
    expect((await pickFuel(storeWith([down()]))).status).toMatchObject({ ready: false, code: 'no_key' });
  });

  it('answers through the picked source, passing the chosen model as a hint', async () => {
    const ep = fakeEndpoint();
    const store = storeWith([endpointSource({ url: '/fuel', id: 'helper', fetch: ep.fetch })]);
    await store.save({ 'text.model': 'claude-haiku-5-5' });
    const ask = await makeModelCall(store);
    expect(await ask('hi')).toBe('the answer');
    expect(ep.seen.at(-1)!.body).toMatchObject({ prompt: 'hi', model: 'claude-haiku-5-5' });
  });

  it('a chosen source that is down is an error at once, never a silent switch to the key', async () => {
    const store = storeWith([down()]);
    await store.setKey('anthropic', KEY);
    await store.save({ 'fuel.source': 'helper' });
    await expect(makeModelCall(store)).rejects.toMatchObject({ name: 'ModelCallError', code: 'no_source' });
    expect(FATAL_CODES.has('no_source')).toBe(true);
  });

  it('on automatic with every source down, falls to the key path (today\'s call)', async () => {
    const store = storeWith([down()]);
    await store.setKey('anthropic', KEY);
    const service = fakeTransport(() => ({ status: 200, body: anthropicReply('from the key') }));
    const ask = await makeModelCall(store, { fetch: service.fetch });
    expect(await ask('hi')).toBe('from the key');
  });

  it("'key' skips every source, and a stale id reads as automatic", async () => {
    const ep = fakeEndpoint();
    const store = storeWith([endpointSource({ url: '/fuel', id: 'helper', fetch: ep.fetch })]);
    await store.save({ 'fuel.source': 'key' });
    expect((await pickFuel(store)).id).toBe('key');
    expect(ep.seen).toHaveLength(0);
    await expect(store.save({ 'fuel.source': 'gone' })).rejects.toThrow(/not an AI fuel this app offers/);
    // a choice saved when the app offered a source it no longer offers reads as automatic
    const config = createInMemoryProvider<ValuesRecord>([]);
    const secrets = dataProviderSecretBackend(createInMemoryProvider<SecretRecord>([]));
    await createByokStore({ config, secrets, fuel: [up(), endpointSource({ url: '/x', id: 'gone' })] }).save({ 'fuel.source': 'gone' });
    expect((await createByokStore({ config, secrets, fuel: [up()] }).values())['fuel.source']).toBe('auto');
  });

  it('waits for no source longer than its deadline, and takes the first ready one in order without waiting for the rest', async () => {
    const hangs: FuelSource = { id: 'slow', probe: () => new Promise(() => undefined), modelCall: () => async () => '' };
    const store = storeWith([hangs, up()]);
    const started = Date.now();
    const pick = await pickFuel(store, { timeoutMs: 50 });
    expect(pick.id).toBe('helper');
    expect(pick.tried[0]).toMatchObject({ id: 'slow', status: { ready: false, code: 'no_source' } });
    expect(Date.now() - started).toBeLessThan(1000);
    const first = storeWith([up(), hangs]);
    const quick = Date.now();
    expect((await pickFuel(first, { timeoutMs: 5000 })).id).toBe('helper');
    expect(Date.now() - quick).toBeLessThan(1000);
    const throws: FuelSource = { id: 'boom', probe: () => Promise.reject(new Error('x')), modelCall: () => async () => '' };
    expect((await pickFuel(storeWith([throws]))).tried[0]!.status).toMatchObject({ ready: false });
  });

  it('fails a call it cannot read the settings for with a ModelCallError, in its own words', async () => {
    const offline = () => Promise.reject(new Error(`offline, last reply: ${KEY}`));
    const unreadable = [
      { effective: () => ({}), secrets: { reveal: offline } },
      { effective: offline, secrets: { reveal: async () => KEY } },
    ];
    for (const settings of unreadable) {
      for (const fuel of [[], [endpointSource({ url: '/x', fetch: fakeEndpoint({ helloStatus: 503 }).fetch })]]) {
        for (const start of [makeModelCall, resolveModel]) {
          const error = await start(fromSection({ ...settings, prefix: 'ai', fuel })).then(() => undefined, (e: Error) => e);
          expect(error).toMatchObject({ name: 'ModelCallError', code: 'no_source', message: 'Could not read the AI settings.' });
          expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain('SECRET');
        }
      }
    }
  });

  it('picks no fuel when hand-written settings cannot be read, and says so in its own words', async () => {
    const noKey = new ModelCallError('no_key', 'none here');
    const failures: Array<[unknown, object]> = [
      [new Error(`offline, last reply: ${KEY}`, { cause: KEY }), { name: 'ModelCallError', code: 'no_source', message: 'Impossible de lire.' }],
      [new DOMException(KEY, 'AbortError'), { name: 'AbortError', message: 'Annulé.' }],
      [noKey, noKey],
    ];
    const messages = { 'panel.load_failed': 'Impossible de lire.', 'call.cancelled': 'Annulé.' };
    for (const [thrown, wanted] of failures) {
      const settings = { catalog: CATALOG, values: () => Promise.reject(thrown), revealKey: async () => KEY };
      const error = await pickFuel(settings, { messages }).catch((e: unknown) => e);
      expect(error).toMatchObject(wanted);
      expect(everythingIn(error)).not.toContain('SECRET');
    }
  });

  it('names the setting, never the value, when it refuses an AI fuel', async () => {
    const store = createByokStore({ fuel: [endpointSource({ url: '/x' })] });
    const error = await store.save({ 'fuel.source': KEY }).catch((e: unknown) => e);
    expect((error as Error).message).toBe('byok: the value of fuel.source is not an AI fuel this app offers');
    expect(everythingIn(error)).not.toContain('SECRET');
  });

  it('does not repeat a service byok does not know, from hand-written settings', async () => {
    const values = async () => ({ 'text.service': KEY, 'text.model': '' }) as never;
    const settings = { catalog: CATALOG, values, revealKey: async () => KEY };
    for (const start of [makeModelCall, resolveModel, pickFuel]) {
      const error = await start(settings).then(() => undefined, (e: unknown) => e);
      expect((error as Error).message).toBe('byok: the catalog does not offer the service that is asked for');
      expect(everythingIn(error)).not.toContain('SECRET');
    }
  });

  it('fails in its own words when the app cannot say the cap of a reply', async () => {
    const { fetch } = fakeEndpoint({});
    const maxOutputTokens = () => {
      throw new Error(KEY);
    };
    const error = await endpointSource({ url: '/x', fetch }).modelCall({ maxOutputTokens })('hi').catch((e: unknown) => e);
    expect(error).toMatchObject({ name: 'ModelCallError', code: 'failed' });
    expect(everythingIn(error)).not.toContain('SECRET');
  });

  it('leaves a cancel a cancel, and a ModelCallError itself, when the cap of a reply throws one', async () => {
    const { fetch } = fakeEndpoint({});
    const noKey = new ModelCallError('no_key', 'none here');
    const capped = (error: unknown, signal?: AbortSignal) =>
      endpointSource({ url: '/x', fetch }).modelCall({ maxOutputTokens: () => { throw error; } })('hi', { signal });
    await expect(capped(noKey)).rejects.toBe(noKey);
    for (const stopped of [capped(new DOMException(KEY, 'AbortError')), capped(new Error(KEY), AbortSignal.abort())]) {
      await expect(stopped).rejects.toMatchObject({ name: 'AbortError', message: 'The call was cancelled.' });
    }
  });

  it('words a setting that fails when it is looked at, at the first read or a later one', async () => {
    const failing = (field: string) => Object.defineProperty({ 'text.service': 'anthropic', 'text.model': '' }, field, { get() { throw new Error(KEY); } });
    const fine = { 'text.service': 'anthropic', 'text.model': '' };
    const settings = (first: object, later: object, fuel: FuelSource[]) => {
      const answers = [first];
      return { catalog: CATALOG, values: async () => (answers.shift() ?? later) as never, revealKey: async () => KEY, fuel };
    };
    const cases = [
      [pickFuel, failing('fuel.source'), fine, []],
      [pickFuel, fine, failing('text.service'), []],
      [makeModelCall, fine, failing('text.model'), [up()]],
    ] as const;
    for (const [start, first, later, fuel] of cases) {
      const error = await start(settings(first, later, [...fuel])).then(() => undefined, (e: unknown) => e);
      expect(error).toMatchObject({ name: 'ModelCallError', code: 'no_source', message: 'Could not read the AI settings.' });
      expect(everythingIn(error)).not.toContain('SECRET');
    }
  });

  it('fails as a ModelCallError when the service is unknown and no source answers', async () => {
    const down = endpointSource({ url: '/x', id: 'down', fetch: fakeEndpoint({ helloStatus: 503 }).fetch });
    const values = async () => ({ 'text.service': KEY, 'text.model': '' }) as never;
    const error = await makeModelCall({ catalog: CATALOG, values, revealKey: async () => KEY, fuel: [down] }).then(() => undefined, (e: unknown) => e);
    expect(error).toMatchObject({ name: 'ModelCallError', code: 'no_source' });
    expect(everythingIn(error)).not.toContain('SECRET');
  });

  it("leaves a cancel a cancel, and a ModelCallError itself, when the host's read throws one", async () => {
    const noKey = new ModelCallError('no_key', 'none here');
    const reading = (error: unknown) =>
      makeModelCall(fromSection({ effective: () => Promise.reject(error), secrets: { reveal: async () => KEY }, prefix: 'ai' }));
    await expect(reading(new DOMException('stopped', 'AbortError'))).rejects.toMatchObject({ name: 'AbortError', message: 'The call was cancelled.' });
    await expect(reading(noKey)).rejects.toBe(noKey);
  });

  it('says a key that cannot be read is not answering, not that none is set', async () => {
    const settings = fromSection({ effective: () => ({}), secrets: { reveal: () => Promise.reject(new Error('offline')) }, prefix: 'ai' });
    const pick = await pickFuel(settings);
    expect(pick).toMatchObject({ id: 'key', status: { ready: false, code: 'no_source' } });
    expect(fuelLine(pick)).toBe('Your Anthropic key: not answering');
  });

  it('is an AbortError when the signal is aborted already, or during the pick', async () => {
    const down = endpointSource({ url: '/x', id: 'down', fetch: fakeEndpoint({ helloStatus: 503 }).fetch });
    for (const fuel of [[], [down], [up()]]) {
      for (const key of ['', KEY]) {
        const settings = fromSection({ effective: () => ({}), secrets: { reveal: async () => key }, prefix: 'ai', fuel });
        await expect(makeModelCall(settings, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError', message: 'The call was cancelled.' });
      }
    }
    for (const reveal of ['', KEY]) {
      const controller = new AbortController();
      const stops: FuelSource = { id: 'stops', probe: async () => (controller.abort(), { ready: false, label: 'Stops', code: 'no_source' }), modelCall: () => async () => '' };
      const settings = fromSection({ effective: () => ({}), secrets: { reveal: async () => reveal }, prefix: 'ai', fuel: [stops] });
      await expect(makeModelCall(settings, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    }
    for (const fuel of [[], [up()]]) {
      for (const failing of ['effective', 'reveal']) {
        const controller = new AbortController();
        const stops = (name: string) => async () => {
          if (name !== failing) return {} as never;
          controller.abort();
          throw new Error('offline');
        };
        const settings = fromSection({ effective: stops('effective'), secrets: { reveal: stops('reveal') }, prefix: 'ai', fuel });
        const started = makeModelCall(settings, { signal: controller.signal });
        if (fuel.length && failing === 'reveal') await started; // the source answers: no key is read
        else await expect(started).rejects.toMatchObject({ name: 'AbortError' });
      }
    }
    for (const chosen of ['up', 'key']) {
      // a pick made before: only the read after it is left to cancel
      const controller = new AbortController();
      const read = <T,>(value: T) => async () => (controller.abort(), value);
      const settings = fromSection({ effective: read({}), secrets: { reveal: read(KEY) }, prefix: 'ai', fuel: [up()] });
      const status = { ready: true, label: chosen };
      const pick = (chosen === 'key' ? { id: 'key', status } : { id: 'up', status, source: up() }) as FuelPick;
      await expect(makeModelCall(settings, { pick, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    }
  });

  it('calls with the pick the page showed, and says which on the call', async () => {
    const ep = fakeEndpoint();
    const store = storeWith([endpointSource({ url: '/fuel', id: 'helper', fetch: ep.fetch })]);
    const shown = await pickFuel(store);
    const ask = await makeModelCall(store, { pick: shown });
    expect(ask.fuel).toBe(shown);
    expect(ep.seen.filter((s) => s.url.endsWith('/hello'))).toHaveLength(1); // not asked again
    expect(await ask('hi')).toBe('the answer');
  });

  it('refuses fuel ids that collide with the setting\'s own words or with each other', () => {
    expect(() => storeWith([up(), up()])).toThrow(/unique/);
    expect(() => storeWith([endpointSource({ url: '/x', id: 'key' })])).toThrow(/'auto' or 'key'/);
    expect(() => byokSchema({ fuel: [{ id: 'auto', label: 'x' }] })).toThrow(/'auto' or 'key'/);
    expect(() => byokSchema({ fuel: [{ id: '', label: 'x' }] })).toThrow();
  });

  it('reads the choice from a host section too, and the host schema offers it only when there is fuel', async () => {
    const settings = fromSection({ effective: () => ({ 'ai.fuel.source': 'key' }), secrets: { reveal: async () => KEY }, prefix: 'ai', fuel: [up()] });
    expect((await pickFuel(settings)).id).toBe('key');
    expect(Object.keys(byokSchema().shape)).not.toContain('fuel.source');
    const shape = byokSchema({ fuel: [{ id: 'helper', label: 'The helper' }] }).shape as Record<string, { parse(v: unknown): unknown }>;
    expect(shape['fuel.source']!.parse(undefined)).toBe('auto');
    expect(() => shape['fuel.source']!.parse('nope')).toThrow();
  });
});

describe('allowance', () => {
  const later = Math.floor(Date.now() / 1000) + 86_400;
  const earlier = Math.floor(Date.now() / 1000) - 60;

  it('reads how much of a plan is used from the hello, leaving out what has reset and what is malformed', async () => {
    const ep = fakeEndpoint({
      hello: {
        fuel: {
          wire: FUEL_WIRE,
          label: 'Laptop, work account',
          unit: 'none',
          allowance: {
            asOf: 5,
            windows: [
              { window: 'seven_day', used: 0.42, resetsAt: later },
              { window: 'five_hour', used: 0.9, resetsAt: earlier }, // reset since
              { window: 'Bad Name!', used: 0.5 },
              { window: 'opus', used: 'lots' },
              { window: 'overflow', used: 7 },
            ],
          },
        },
      },
    });
    const source = endpointSource({ url: 'http://127.0.0.1:8790/api/tube', id: 'laptop-work', fetch: ep.fetch });
    expect(await source.probe()).toEqual({
      ready: true,
      label: 'Laptop, work account',
      unit: 'none',
      allowance: { asOf: 5, windows: [{ window: 'seven_day', used: 0.42, resetsAt: later }, { window: 'overflow', used: 1 }] },
    });
  });

  it('says nothing when the allowance is not a list of windows', async () => {
    const ep = fakeEndpoint({ hello: { fuel: { wire: FUEL_WIRE, label: 'H', unit: 'none', allowance: { windows: 'x' } } } });
    expect(await endpointSource({ url: 'http://h', fetch: ep.fetch }).probe()).toEqual({ ready: true, label: 'H', unit: 'none' });
  });

  it('shows the window closest to its limit beside an included fuel', () => {
    const allowance = { windows: [{ window: 'seven_day', used: 0.42 }, { window: 'five_hour', used: 0.1 }] };
    expect(fuelLine({ status: { ready: true, label: 'Laptop, work account', unit: 'none', allowance } })).toBe(
      "Laptop, work account: included, no extra spend · 42% of this week's allowance used",
    );
    expect(mostUsedWindow({ windows: [{ window: 'five_hour', used: 0.95 }, { window: 'seven_day', used: 0.42 }] })?.window).toBe('five_hour');
    expect(fuelLine({ status: { ready: true, label: 'Srv', unit: 'none', allowance: { windows: [{ window: 'seven_day_opus', used: 0.5 }] } } })).toBe(
      'Srv: included, no extra spend · 50% of the seven day opus allowance used',
    );
    expect(mostUsedWindow(undefined)).toBeUndefined();
  });

  it('is shown beside the cost for a fuel that charges per call', () => {
    const allowance = { windows: [{ window: 'day', used: 0.12 }] };
    expect(fuelLine({ status: { ready: true, label: 'Wallet', unit: 'usd', allowance } })).toBe("Wallet: cost not estimated · 12% of today's allowance used");
    expect(fuelLine({ status: { ready: true, label: 'Wallet', unit: 'usd', allowance } }, { cost: 0.48 })).toBe("Wallet: about $0.48 · 12% of today's allowance used");
    expect(fuelLine({ status: { ready: true, label: 'Proxy', unit: 'credits', balance: 212, allowance } }, { cost: 3 })).toBe(
      "Proxy: about 3 credits (212 left) · 12% of today's allowance used",
    );
  });

  it("names a wallet's calendar caps (hour, day, week, month) as allowances", () => {
    const line = (window: string) =>
      fuelLine({ status: { ready: true, label: 'Wallet', unit: 'none', allowance: { windows: [{ window, used: 0.12 }] } } });
    expect(line('day')).toBe("Wallet: included, no extra spend · 12% of today's allowance used");
    expect(line('month')).toBe("Wallet: included, no extra spend · 12% of this month's allowance used");
    expect(line('hour')).toBe("Wallet: included, no extra spend · 12% of this hour's allowance used");
    expect(line('week')).toBe("Wallet: included, no extra spend · 12% of this week's allowance used");
  });

  it('reads the hello a wallet on this machine sends (tokwallet, a calls cap per day)', async () => {
    const ep = fakeEndpoint({
      hello: { fuel: { wire: FUEL_WIRE, label: 'Claude plan, this Mac', unit: 'none', allowance: { asOf: 5, windows: [{ window: 'day', used: 0.25, resetsAt: 4102444800 }] } } },
    });
    const status = await endpointSource({ id: 'wallet', url: 'http://127.0.0.1:8791/fuel', fetch: ep.fetch }).probe();
    expect(fuelLine({ status })).toBe("Claude plan, this Mac: included, no extra spend · 25% of today's allowance used");
  });
});

describe('fuelLine', () => {
  it('says what pays before the person sends', () => {
    expect(fuelLine({ status: { ready: true, label: 'Team relay', unit: 'none' } })).toBe('Team relay: included, no extra spend');
    expect(fuelLine({ status: { ready: true, label: 'Your Anthropic key', unit: 'usd' } }, { cost: 0.48 })).toBe('Your Anthropic key: about $0.48');
    expect(fuelLine({ status: { ready: true, label: 'Your Anthropic key', unit: 'usd' } })).toBe('Your Anthropic key: cost not estimated');
    expect(fuelLine({ status: { ready: true, label: 'Credits', unit: 'credits', balance: 212.4 } }, { cost: 2.2 })).toBe('Credits: about 3 credits (212 left)');
    expect(fuelLine({ status: { ready: false, label: 'The helper', code: 'no_source' } })).toBe('The helper: not answering');
    expect(fuelLine({ status: { ready: false, label: 'Your Anthropic key', code: 'no_key' } })).toBe('Your Anthropic key: no key set');
    expect(fuelLine({ status: { ready: false, label: 'Credits', code: 'no_credit' } })).toBe('Credits: no credit left');
  });
});
