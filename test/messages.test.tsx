// @vitest-environment jsdom
/**
 * The words seam (byok#11): a host supplies every word the panel and the errors show.
 * A "translation" here marks each default sentence with its key, so any English left over is a miss.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_MESSAGES, fill, formatCost, plainError, priceLine, resolveMessages, sentenceFor, sentWords, SENTENCES, type Messages } from '../src';
import { modelCall } from '../src/call';
import { ByokPanel } from '../src/react';
import { memoryStore } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

/** A complete record: `<key>` plus the sentence's own placeholders. `satisfies` makes a gap a type error. */
const marked = Object.fromEntries(
  Object.entries(DEFAULT_MESSAGES).map(([key, text]) => [key, `<${key}>${(text.match(/\{\w+\}/g) ?? []).join(' ')}`]),
) as unknown as Messages;
const translation = { ...marked } satisfies Messages;

/** The fixed English pieces of every default sentence (what is left when the placeholders go). */
const englishPieces = Object.values(DEFAULT_MESSAGES)
  .flatMap((text) => text.split(/\{\w+\}|\$/))
  .map((piece) => piece.trim())
  .filter((piece) => piece.length >= 5);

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

const everythingShown = () =>
  [container.textContent, ...[...container.querySelectorAll('[aria-label],[placeholder]')].map((el) => `${el.getAttribute('aria-label')} ${el.getAttribute('placeholder')}`)].join('\n');

describe('messages on the panel', () => {
  it('shows none of the default English with a complete record, before and after Forget', async () => {
    const { store } = memoryStore();
    await store.setKey('anthropic', 'sk-ant-SECRET-1');
    await store.setKey('openai', 'sk-proj-SECRET-2');
    await act(async () => root.render(<ByokPanel store={store} messages={translation} />));
    await settle();
    let shown = everythingShown();
    expect(shown + container.innerHTML).not.toContain('SECRET');
    expect(englishPieces.filter((piece) => shown.includes(piece))).toEqual([]);
    expect(shown).toContain('<panel.service>');
    expect(shown).toContain('<other.title>');

    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label^="<key.forget_label>"]')!.click());
    await settle();
    shown = everythingShown();
    expect(shown + container.innerHTML).not.toContain('SECRET');
    expect(englishPieces.filter((piece) => shown.includes(piece))).toEqual([]);
    expect(shown).toContain('<panel.undo>');
    expect(shown).toContain('<panel.forgot>');
  });

  it('shows the English for any key the host leaves out', async () => {
    const { store } = memoryStore();
    await act(async () => root.render(<ByokPanel store={store} messages={{ 'panel.service': 'Service IA' }} />));
    await settle();
    expect(container.textContent).toContain('Service IA');
    expect(container.textContent).toContain('Save key'); // not translated: stays English
  });

  it('says where the key is kept in the host\'s words', async () => {
    const { store } = memoryStore();
    await act(async () => root.render(<ByokPanel store={store} messages={{ 'store.in_this_browser': 'Gardée dans ce navigateur.' }} />));
    await settle();
    expect(container.textContent).toContain('Gardée dans ce navigateur.');
  });
});

describe('messages in the errors and the wording helpers', () => {
  it('sentenceFor and plainError use the host\'s sentence, with the same placeholders', () => {
    const messages = { 'error.model': 'Le modèle « {model} » n\'existe pas chez {name}.' };
    expect(sentenceFor('model', { name: 'OpenAI' }, { model: 'gpt-x', messages })).toBe('Le modèle « gpt-x » n\'existe pas chez OpenAI.');
    const error = plainError('model', { name: 'OpenAI' }, { model: 'gpt-x', messages });
    expect(error.code).toBe('model');
    expect(error.message).toBe('Le modèle « gpt-x » n\'existe pas chez OpenAI.');
    // Without messages, exactly the English as before.
    expect(plainError('bad_key', { name: 'Google' }).message).toBe('Google refused the key. Check it in Settings, or paste a new one.');
    expect(fill(SENTENCES.bad_key, { name: 'Google' })).toBe(plainError('bad_key', { name: 'Google' }).message);
    expect(fill('{constructor} {a}', { a: 1 })).toBe('{constructor} 1');
    expect(sentenceFor('failed', { name: 'Google' }, { status: 500 })).toBe('The call to Google failed. It answered 500.');
  });

  it('a missing key fails in the host\'s words, before any request', () => {
    expect(() => modelCall({ service: 'anthropic', model: '', apiKey: ' ' }, { messages: { 'error.no_key': 'Aucune clé {name}.' } })).toThrow('Aucune clé Anthropic.');
  });

  it('formatCost, sentWords and priceLine take the words too, and a host\'s `undefined` keeps the English', () => {
    const none = { price: null };
    expect(formatCost(null, { 'cost.not_estimated': 'coût non estimé' })).toBe('coût non estimé');
    expect(formatCost(0.48, { 'cost.about': 'environ {amount}' })).toBe('environ $0.48');
    expect(sentWords({ words: 81_200, replyWords: 300, model: none, messages: { 'cost.sent': '{words} mots envoyés ({cost})' } })).toBe('81,000 mots envoyés (cost not estimated)');
    expect(priceLine({ price: { input_per_mtok: 4, output_per_mtok: 20, source: 'test' } }, { 'price.known': '{input} $ / {output} $' })).toBe('4 $ / 20 $');
    expect(resolveMessages({ 'panel.undo': undefined })['panel.undo']).toBe('Undo');
  });

  it('the default record carries every error code, so no sentence is missing', () => {
    for (const code of Object.keys(SENTENCES)) expect(DEFAULT_MESSAGES).toHaveProperty(`error.${code}`);
  });
});
