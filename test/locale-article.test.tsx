// @vitest-environment jsdom
/**
 * The English that stayed fixed after a full translation (byok#16): amounts and numbers by
 * locale, the article before a service name, the order of the where/sent line, the cancel message.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CATALOG, formatCost, formatDollars, roundWords, sentWords } from '../src';
import { modelCall } from '../src/call';
import { KeyField } from '../src/react';
import { fakeTransport } from './helpers';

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

describe('amounts and numbers follow the locale, English by default', () => {
  it('the default is what it always was', () => {
    expect(formatDollars(0.4812)).toBe('$0.48');
    expect(formatDollars(13.4)).toBe('$13');
    expect(formatDollars(0.01234)).toBe('$0.012');
    expect(roundWords(91_600)).toBe('92,000');
    expect([0.4812, 2.31].map(formatDollars)).toEqual(['$0.48', '$2.3']); // .map passes an index as the 2nd argument
  });

  it('a locale gives its decimal mark, its grouping and its currency placement', () => {
    const fr = formatDollars(0.4812, { locale: 'fr-FR' });
    expect(fr).toContain('0,48');
    expect(fr).not.toBe('$0.48');
    expect(roundWords(91_600, { locale: 'de-DE' })).toBe('92.000');
    expect(formatCost(0.48, { 'cost.about': 'environ {amount}' }, { locale: 'fr-FR' })).toContain('0,48');
    const sent = sentWords({ words: 81_200, replyWords: 300, model: { price: null }, locale: 'de-DE' });
    expect(sent).toContain('81.000');
  });
});

describe('the article before a service name', () => {
  const words = { 'key.get': 'Get {article} {name} key' };
  const get = async (service: object) => {
    await act(async () =>
      root.render(<KeyField service={{ ...CATALOG.anthropic!, ...service }} keyRef={null} onSave={async () => true} onForget={() => {}} messages={words} />),
    );
    await settle();
    return container.textContent ?? '';
  };

  it('the service says it, where the vowel rule is wrong ("xAI" is "an")', async () => {
    expect(await get({ name: 'xAI', article: 'an' })).toContain('Get an xAI key');
  });

  it('or the vowel rule decides, as before', async () => {
    expect(await get({ name: 'OpenAI' })).toContain('Get an OpenAI key');
    expect(await get({ name: 'Google' })).toContain('Get a Google key');
  });
});

describe('the order of the where/sent line', () => {
  it('is one template, so another language can put it the other way round', async () => {
    const messages = { 'key.where_sent': '{sent} / {where}', 'key.sent_to': 'Envoyée à {name} {when}.' };
    await act(async () =>
      root.render(<KeyField service={CATALOG.anthropic!} keyRef={null} onSave={async () => true} onForget={() => {}} where="Stockée ici." messages={messages} />),
    );
    await settle();
    const text = container.textContent ?? '';
    expect(text).toContain('Envoyée à Anthropic');
    expect(text.indexOf('Envoyée')).toBeLessThan(text.indexOf('Stockée ici.'));
    expect(text).toContain('/ Stockée ici.');
  });
});

describe('the cancel message', () => {
  const abort = async (messages?: Record<string, string>) => {
    const controller = new AbortController();
    const { fetch } = fakeTransport(() => {
      controller.abort();
      return new Error('network down while cancelling');
    });
    const call = modelCall({ service: 'anthropic', model: '', apiKey: 'sk-ant-SECRET-1' }, { fetch, maxRetries: 0, messages });
    return call('hi', { signal: controller.signal }).catch((e) => e);
  };

  it('is in the host words', async () => {
    const error = await abort({ 'call.cancelled': 'Appel annulé.' });
    expect(error.name).toBe('AbortError');
    expect(error.message).toBe('Appel annulé.');
  });

  it('is the English one by default, and never carries the key', async () => {
    const error = await abort();
    expect(error.message).toBe('The call was cancelled.');
    expect(String(error.message)).not.toContain('SECRET');
  });
});
