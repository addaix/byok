// @vitest-environment jsdom
/**
 * Pictures in a prompt (addaix/byok#19): the vision flag in the catalog, image parts passed to the
 * service unchanged, a plain error when the model or the AI fuel cannot read them, and what the
 * pictures cost. No real service is called.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { modelCall, type KeyedChoice } from '../src/call';
import {
  CATALOG,
  costOf,
  endpointSource,
  FATAL_CODES,
  FUEL_WIRE,
  IMAGE_TOKEN_RULES,
  imageTokens,
  ModelCallError,
  modelChoice,
  promptImages,
  promptText,
  visionModels,
  type Catalog,
  type FuelSource,
  type Prompt,
} from '../src';
import { ByokPanel } from '../src/react';
import { createInMemoryProvider } from '@zodal/store';
import { createByokStore, type SecretRecord, type ValuesRecord } from '../src';
import { dataProviderSecretBackend } from '../src/store';
import { anthropicReply, fakeTransport } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = 'sk-ant-api03-SECRETSECRETSECRET-1234';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const withPicture: Prompt = [
  { type: 'text', text: 'What is in this frame?' },
  { type: 'file', data: PNG, mediaType: 'image/png' },
];

/** A catalog whose only Anthropic model cannot read images. */
const BLIND: Catalog = {
  anthropic: { ...CATALOG.anthropic!, models: [{ id: 'claude-text-only', label: 'Text only', note: '', price: null, vision: false }] },
};

describe('the vision flag', () => {
  it('marks every model of the default catalog as reading images', () => {
    for (const service of Object.values(CATALOG)) {
      expect(service!.models.every((m) => m.vision === true)).toBe(true);
      expect(visionModels(service!.id)).toEqual(service!.models);
    }
    expect(visionModels('anthropic', BLIND)).toEqual([]);
  });

  it('a prompt is its text and its pictures', () => {
    expect(promptText('plain')).toBe('plain');
    expect(promptImages('plain')).toEqual([]);
    expect(promptText([{ type: 'text', text: 'a' }, { type: 'file', data: PNG, mediaType: 'image' }, { type: 'text', text: 'b' }])).toBe('a\n\nb');
    expect(promptImages(withPicture)).toHaveLength(1);
  });
});

describe('a call with pictures', () => {
  it('sends the image part to the service unchanged, in one user message', async () => {
    const { fetch, sent } = fakeTransport(() => ({ status: 200, body: anthropicReply('a cat') }));
    const choice: KeyedChoice = { service: 'anthropic', model: '', apiKey: KEY };
    expect(await modelCall(choice, { fetch })(withPicture)).toBe('a cat');
    const messages = sent[0]!.body.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    expect(messages).toHaveLength(1);
    expect(messages[0]!.role).toBe('user');
    expect(messages[0]!.content.map((c) => c.type)).toEqual(['text', 'image']); // Anthropic's own block type
    expect(JSON.stringify(messages[0]!.content[1])).toContain(PNG);
  });

  it('a plain prompt still goes as before', async () => {
    const { fetch, sent } = fakeTransport(() => ({ status: 200, body: anthropicReply('hi') }));
    await modelCall({ service: 'anthropic', model: '', apiKey: KEY }, { fetch })('Say hi');
    expect(JSON.stringify(sent[0]!.body.messages)).toContain('Say hi');
  });

  it('the reply cap by prompt sees the text of a prompt with parts', async () => {
    const { fetch, sent } = fakeTransport(() => ({ status: 200, body: anthropicReply('ok') }));
    const seen: string[] = [];
    const cap = (p: string) => (seen.push(p), 99);
    await modelCall({ service: 'anthropic', model: '', apiKey: KEY }, { fetch, maxOutputTokens: cap })(withPicture);
    expect(seen).toEqual(['What is in this frame?']);
    expect(sent[0]!.body.max_tokens).toBe(99);
  });

  it('refuses at once, before any request, when the model cannot read images; text still goes', async () => {
    const { fetch, sent } = fakeTransport(() => ({ status: 200, body: anthropicReply('ok') }));
    const call = modelCall({ service: 'anthropic', model: 'claude-text-only', apiKey: KEY }, { fetch, catalog: BLIND });
    const error = await call(withPicture).catch((e: unknown) => e as ModelCallError);
    expect(error).toBeInstanceOf(ModelCallError);
    expect((error as ModelCallError).code).toBe('no_vision');
    expect((error as ModelCallError).message).toBe('Anthropic cannot look at pictures with this choice. Pick a model or AI fuel that reads images in Settings.');
    expect(sent).toHaveLength(0);
    expect(FATAL_CODES.has('no_vision')).toBe(true);
    expect(await call('text only')).toBe('ok');
  });

  it('an AI fuel endpoint (text-only wire) refuses pictures at once and stays ready', async () => {
    const posted: unknown[] = [];
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/hello')) {
        return new Response(JSON.stringify({ fuel: { wire: FUEL_WIRE, label: 'The helper', unit: 'none' } }), { status: 200 });
      }
      posted.push(JSON.parse(String(init?.body)));
      return new Response('data: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }) as typeof globalThis.fetch;
    const source = endpointSource({ url: '/fuel', id: 'helper', fetch });
    expect((await source.probe()).ready).toBe(true);
    const error = await source.modelCall()(withPicture).catch((e: unknown) => e as ModelCallError);
    expect((error as ModelCallError).code).toBe('no_vision');
    expect(posted).toHaveLength(0);
    expect((await source.probe()).ready).toBe(true); // a picture is not the source's failure
  });
});

describe('what pictures cost', () => {
  it("follows each service's published rule", () => {
    // Anthropic: width x height / 750 within about 1.2 MP (its guide: 1092 x 1092 ~ 1590 tokens)
    expect(IMAGE_TOKEN_RULES.anthropic({ width: 1092, height: 1092 })).toBe(1590);
    expect(IMAGE_TOKEN_RULES.anthropic({ width: 200, height: 200 })).toBe(54);
    expect(IMAGE_TOKEN_RULES.anthropic({ width: 4000, height: 4000 })).toBeLessThanOrEqual(1640); // shrunk first
    // OpenAI, high detail: 1024 x 1024 is 765 tokens, 2048 x 4096 is 1105 (its guide's examples)
    expect(IMAGE_TOKEN_RULES.openai({ width: 1024, height: 1024 })).toBe(765);
    expect(IMAGE_TOKEN_RULES.openai({ width: 2048, height: 4096 })).toBe(1105);
    // Google: 258 for a small picture, 258 per 768 x 768 tile otherwise
    expect(IMAGE_TOKEN_RULES.google({ width: 300, height: 300 })).toBe(258);
    expect(IMAGE_TOKEN_RULES.google({ width: 1536, height: 800 })).toBe(258 * 4);
  });

  it('sums the pictures of a run, ignores a size that is not a picture, and adds them to the cost', () => {
    const sizes = [
      { width: 1092, height: 1092 },
      { width: 0, height: 10 },
      { width: 200, height: 200 },
    ];
    const tokens = imageTokens('anthropic', sizes);
    expect(tokens).toBe(1590 + 54);
    const opus = CATALOG.anthropic!.models[0]!;
    const without = costOf({ inputTokens: 1000, outputTokens: 100 }, opus)!;
    const withImages = costOf({ inputTokens: 1000, outputTokens: 100, imageTokens: tokens }, opus)!;
    expect(withImages - without).toBeCloseTo((tokens * opus.price!.input_per_mtok) / 1_000_000, 12);
  });
});

describe('the panel', () => {
  /** The model options the panel shows for a catalog. */
  async function modelOptions(needsVision: boolean): Promise<string[]> {
    const store = createByokStore({
      config: createInMemoryProvider<ValuesRecord>([]),
      secrets: dataProviderSecretBackend(createInMemoryProvider<SecretRecord>([])),
      catalog: BLIND,
    });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<ByokPanel store={store} needsVision={needsVision} />));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    const options = [...container.querySelectorAll('option')].map((o) => o.textContent ?? '');
    await act(async () => root.unmount());
    container.remove();
    return options;
  }

  it('marks a model that cannot read images, only when the host needs pictures', async () => {
    expect(await modelOptions(true)).toContain('Text only (default) (cannot read images)');
    expect((await modelOptions(false)).some((o) => o.includes('cannot read images'))).toBe(false);
  });

  it('a fuel source that does not say it reads parts gets the text alone, and pictures are refused', async () => {
    const { makeModelCall } = await import('../src/call');
    const seen: unknown[] = [];
    const signals: (AbortSignal | undefined)[] = [];
    const textOnly: FuelSource = {
      id: 'old',
      probe: async () => ({ ready: true, label: 'The old helper', unit: 'none' }),
      // typed for text, as sources were before parts: must still compile under strict
      modelCall: () => async (prompt: string, options?: { signal?: AbortSignal }) => {
        seen.push(prompt);
        signals.push(options?.signal);
        return 'ok';
      },
    };
    const store = createByokStore({
      config: createInMemoryProvider<ValuesRecord>([]),
      secrets: dataProviderSecretBackend(createInMemoryProvider<SecretRecord>([])),
      fuel: [textOnly],
    });
    const call = await makeModelCall(store);
    expect(await call([{ type: 'text', text: 'hello' }])).toBe('ok');
    expect(seen).toEqual(['hello']); // a string, as before parts existed
    const controller = new AbortController();
    await call('again', { signal: controller.signal });
    expect(signals[1]).toBe(controller.signal); // the call's options reach the source
    const error = await call(withPicture).catch((e: unknown) => e as ModelCallError);
    expect(error).toMatchObject({ code: 'no_vision' });
    expect(String((error as Error).message)).toContain('The old helper');
    expect(seen).toHaveLength(2); // nothing was sent for the picture

    const reader: FuelSource = { ...textOnly, id: 'new', parts: true };
    const both = createByokStore({
      config: createInMemoryProvider<ValuesRecord>([]),
      secrets: dataProviderSecretBackend(createInMemoryProvider<SecretRecord>([])),
      fuel: [reader],
    });
    await (await makeModelCall(both))(withPicture);
    expect(seen[2]).toBe(withPicture); // a source that reads parts gets them unchanged
  });

  it('a custom model id is not known to read images, so it is neither refused nor claimed', () => {
    const custom = modelChoice('openai', 'my-own-model', { openai: { ...CATALOG.openai!, customModels: true } });
    expect(custom.id).toBe('my-own-model');
    expect(custom.vision).toBeUndefined();
  });
});

