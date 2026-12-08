// @vitest-environment jsdom
/**
 * The panel's "AI fuel" section: shown only when the store offers fuel, each source says whether
 * it answers, and a choice is saved.
 */
import { createInMemoryProvider } from '@zodal/store';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createByokStore, type FuelSource, type SecretRecord, type ValuesRecord } from '../src';
import { ByokPanel } from '../src/react';
import { dataProviderSecretBackend } from '../src/store';
import { memoryStore } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

const relay: FuelSource = {
  id: 'relay',
  probe: async () => ({ ready: true, label: 'Team relay', unit: 'none' }),
  modelCall: () => async () => 'x',
};
const offline: FuelSource = {
  id: 'local',
  probe: async () => ({ ready: false, label: 'Local helper', code: 'no_source' }),
  modelCall: () => async () => 'x',
};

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

describe('ByokPanel AI fuel', () => {
  it('is absent when the app offers no fuel', async () => {
    await act(async () => root.render(<ByokPanel store={memoryStore().store} />));
    await settle();
    expect(container.querySelector('.byok-fuel')).toBeNull();
  });

  it('lists Automatic, each source with its state, and the key; a choice is saved', async () => {
    const store = createByokStore({
      config: createInMemoryProvider<ValuesRecord>([]),
      secrets: dataProviderSecretBackend(createInMemoryProvider<SecretRecord>([])),
      fuel: [relay, offline],
    });
    await act(async () => root.render(<ByokPanel store={store} />));
    await settle();
    const fieldset = container.querySelector('.byok-fuel')!;
    expect(fieldset.querySelector('legend')!.textContent).toBe('AI fuel');
    const text = fieldset.textContent!;
    expect(text).toContain('Automatic');
    expect(text).toContain('Team relay included, no extra spend');
    expect(text).toContain('Local helper not answering');
    expect(text).toContain('Your own key');
    const radios = [...fieldset.querySelectorAll<HTMLInputElement>('input[type=radio]')];
    expect(radios.map((r) => r.value)).toEqual(['auto', 'relay', 'local', 'key']);
    expect(radios[0]!.checked).toBe(true);
    await act(async () => radios[3]!.click());
    await settle();
    expect((await store.values())['fuel.source']).toBe('key');
  });
});
