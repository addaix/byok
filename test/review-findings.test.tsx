// @vitest-environment jsdom
/**
 * Findings of an adversarial review of the message plumbing (#13, #14), each a test that failed
 * before its fix: English left in a fully translated panel, a key pasted where a model id goes,
 * and placeholders no type can check.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkMessages, CATALOG, DEFAULT_MESSAGES, modelChoice, resolveMessages, say, type Messages } from '../src';
import { modelCall } from '../src/call';
import { ByokPanel, KeyField } from '../src/react';
import { fakeTransport, memoryStore } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

/** Every word of the record marked with its key, so English that is not from the record shows. */
const marked = Object.fromEntries(
  Object.entries(DEFAULT_MESSAGES).map(([k, t]) => [k, `<${k}>${(t.match(/\{\w+\}/g) ?? []).join(' ')}`]),
) as unknown as Messages;

describe('English that survives a complete translation', () => {
  it('the saved-key mask is in the host words, and never the backend\'s own text', async () => {
    const { store } = memoryStore();
    await store.setKey('anthropic', 'sk-ant-SECRET-1');
    await store.setKey('openai', 'sk-proj-SECRET-2');
    await act(async () => root.render(<ByokPanel store={store} messages={marked} />));
    await settle();
    expect(container.textContent).not.toContain('(set)');
    expect(container.textContent).toContain('<key.masked>');
    expect(container.innerHTML).not.toContain('SECRET');
  });

  it('a backend whose mask ends with the key\'s last characters never puts them in the DOM', async () => {
    const { store } = memoryStore();
    await store.setKey('anthropic', 'sk-ant-SECRET-abcd');
    const view = await store.load();
    (view.keys.anthropic as { masked: string }).masked = '••••abcd';
    const leaky = { ...store, load: async () => view } as typeof store;
    await act(async () => root.render(<ByokPanel store={leaky} messages={marked} />));
    await settle();
    expect(container.textContent).not.toContain('abcd');
  });

  it('KeyField translates the own store\'s where, as ByokPanel does', async () => {
    const { store } = memoryStore();
    await act(async () =>
      root.render(
        <KeyField service={store.catalog.anthropic!} keyRef={null} onSave={async () => true} onForget={() => {}} where={store.where} messages={marked} />,
      ),
    );
    await settle();
    expect(container.textContent).not.toContain('Kept in this browser');
  });
});

describe('a key pasted where a model id goes', () => {
  it('never reaches an error message', async () => {
    const { fetch } = fakeTransport(() => ({ status: 404, body: { error: { message: 'nf' } } }));
    const catalog = { openai: { ...CATALOG.openai!, customModels: true } };
    const err = await modelCall(
      { service: 'openai', model: 'sk-proj-SECRET-x', apiKey: 'sk-proj-SECRET-2' },
      { catalog, fetch, maxRetries: 0 },
    )('hi').catch((e) => e);
    expect(String(err.message)).not.toContain('SECRET');
  });

  it('is not offered as a model: the default one is used', () => {
    const catalog = { openai: { ...CATALOG.openai!, customModels: true } };
    expect(modelChoice('openai', 'sk-proj-SECRET-x', catalog).id).not.toContain('SECRET');
    expect(modelChoice('openai', 'AIzaSyD-SECRET', catalog).id).not.toContain('SECRET');
    expect(modelChoice('openai', ' my-fine-tune ', catalog).id).toBe('my-fine-tune'); // a real custom id still works
  });
});

describe('placeholders a translation may get wrong', () => {
  it('checkMessages reports an unknown or a missing placeholder against the English', () => {
    expect(checkMessages(DEFAULT_MESSAGES)).toEqual([]);
    const problems = checkMessages({ 'error.model': 'Modèle {modele} inconnu chez {nom}.' });
    expect(problems).toEqual([
      { key: 'error.model', unknown: ['modele', 'nom'], missing: ['name', 'model'] },
    ]);
    expect(checkMessages({ 'panel.undo': 'Annuler' })).toEqual([]);
  });

  it('a record with an unknown placeholder still shows the braces (so the check is worth running)', () => {
    expect(say(resolveMessages({ 'error.model': '{modele}' }), 'error.model', { model: 'm', name: 'n' })).toContain('{');
  });
});
