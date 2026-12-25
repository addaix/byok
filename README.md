# byok

Bring your own AI keys, for browser apps: the person picks an AI service and a model, pastes their own API key, and your web app calls the service straight from their browser with it, with no backend of yours in between.

For developers of web apps that make AI calls client-side. Server-side key platforms (`@byok-sdk/*`) and browser-extension kits (`@amenophis1er/byok`) solve neighbouring problems; byok is a settings section you mount in a web app's own settings, over [Vercel's AI SDK](https://ai-sdk.dev) (`ai`).

It gives you four things such apps usually write themselves:

- **A settings schema** ([Zod](https://zod.dev)): per capability, which service and which model, plus one secret key per service. Mount it in your app's settings, or use byok's own store and panel.
- **The call**: settings in, `(prompt) => Promise<string>` out, with errors a person can act on ("Anthropic refused the key. Check it in Settings, or paste a new one.") whose text never includes the key.
- **A cost estimate** before a run, from a stated price; "cost not estimated" rather than $0 when there is none.
- **A key field** (React) that keeps the key out of DOM attributes, the page's HTML and React state, and asks password managers not to save it ([the tests](test/react.test.tsx)).

```bash
npm install @addaix/byok zod ai
```

## Quick start

```ts
import { createByokStore } from '@addaix/byok';
import { makeModelCall } from '@addaix/byok/call';

const settings = createByokStore();            // kept in this browser
await settings.setKey('anthropic', pastedKey); // from your key field
await settings.save({ 'text.model': 'claude-sonnet-5-5' });

const ask = await makeModelCall(settings);
const answer = await ask('Summarise this in one line: ...');
```

`@addaix/byok/call` is the only entry that loads the AI SDK; import it lazily (`await import('@addaix/byok/call')`) to keep the SDK out of your first download.

A settings panel, if your app has none:

```tsx
import { ByokPanel } from '@addaix/byok/react';

<ByokPanel />  // service, model and its price, the key, other keys, Undo after Forget
```

Each service's default model is the first in its list, the most capable, which is also the most expensive (Claude Opus for Anthropic). Save a `text.model`, or pass a catalog that lists a cheaper model first.

## AI fuel: other ways to pay than a key

A key in the browser is one kind of AI fuel. An app can also offer endpoints that hold the credential themselves (a relay its operator runs with its own key, a metered proxy that counts credits, a helper on the person's own machine), and the person picks in Settings, or leaves it on Automatic: the first endpoint that answers, then their own key.

```ts
import { createByokStore, endpointSource, pickFuel, fuelLine } from '@addaix/byok';
import { makeModelCall } from '@addaix/byok/call';

const settings = createByokStore({ fuel: [endpointSource({ id: 'relay', url: '/api/fuel' })] });

const pick = await pickFuel(settings);        // which fuel a call made now would use
fuelLine(pick);                               // "Team relay: included, no extra spend", or "Your Anthropic key: about $0.03"
const ask = await makeModelCall(settings, { pick }); // calls with exactly the fuel the person was shown
```

Without `pick`, `makeModelCall` picks once itself; either way the returned function carries the pick as `ask.fuel`, and `onUsage` gets `fuel` (which one answered) and `unit` (`usd`, `credits`, or `none` when the person is not charged per call), so an app that prices usage as the person's own spend checks `unit` first.

- Without `fuel`, nothing changes: the key, as before.
- **How much of a plan is left.** An endpoint on a plan may say, in its hello, how much of each usage window is used (`allowance`, see `docs/endpoint.md`). `fuelLine`, `fuelState` and the panel then add the window closest to its limit: "Laptop, work account: included, no extra spend · 42% of this week's allowance used", or "Wallet: about $0.03 · 12% of today's allowance used". `mostUsedWindow(status.allowance)` gives it to code that ranks several plans.
- **A choice is kept.** If the person chose an endpoint and it is not answering, the call fails at once (`no_source`); it never switches to a key that costs money. Automatic falls back to the key, and `fuelLine` says so before anything is sent.
- `pickFuel` asks every endpoint at once, waits for none longer than 3 s (`timeoutMs`), and takes the first ready one in the app's order as soon as it is known.
- `ByokPanel` shows an **AI fuel** section (Automatic, each endpoint with whether it answers now, your own key) only when the store offers fuel. A host mounting byok's schema passes `byokSchema({ fuel })` to get the `fuel.source` field in its own form, and `fromSection({ ..., fuel })`.
- The endpoint speaks a small public wire, `fuel/1`: `GET hello` (a label, the unit a run is counted in, a balance) and `POST complete` (an AI SDK UI message stream). Its errors arrive as byok's codes; its own words are never shown. Spec and a minimal server: [docs/endpoint.md](docs/endpoint.md).
- A source is any object with `id`, `probe()` and `modelCall()` (`FuelSource`), so an app can bring its own.
- **A wallet on the person's machine**: [tokwallet](https://github.com/addaix/tokwallet) (Python) serves `fuel/1` on `127.0.0.1` for the owner's own pages, with caps per page and a record of every call; its caps show as "12% of today's allowance used".
- Limits that must bind (a spend cap per page, which pages may use it, revoking one) live in the endpoint, which sees the request's `Origin`; a limit in page code is one the page can remove.
- **Terms**: whether an endpoint may spend a subscription, an API key or a local model, for its owner or in software for other people, provider by provider: [docs/research/provider-terms.md](docs/research/provider-terms.md).
- The prompt goes to the endpoint, so a host's privacy notice covers that flow as it covers the call to a service.

**Upgrading to 0.5:** `Messages` gains `fuel.window.hour`, `fuel.window.day` and `fuel.window.month` (a wallet's caps), so a full translation typed `Messages` needs them.

**Upgrading from 0.1:** behaviour is unchanged without `fuel`. Types widen: `ModelCallErrorCode` gains `no_source`, and `Messages` gains the `fuel.*` and `error.no_source` keys, so a full translation typed `Messages`, or an exhaustive `switch` or `Record` over the codes, needs the new entries.

## Errors a person can act on

Every failure is a `ModelCallError` with a `code` and one fixed sentence: `no_key`, `bad_key`, `no_credit`, `rate_limit`, `model`, `busy`, `network`, `cut_off`, `declined`, `failed`, `no_source` (a chosen AI fuel endpoint is not answering, or the settings could not be read), and `no_vision` (the prompt holds pictures and the chosen model, or an AI fuel endpoint, cannot read them). The service's own error text is never passed on, because some services quote part of the key in it. A missing key fails at once, before any request. A cancelled call (`signal`) is an `AbortError`, in byok's words. A `ModelCallError` that your own code throws (your `fetch`, your settings) reaches the caller as it is, so put no text from a storage or a service in one. `FATAL_CODES` are the ones after which retrying with the same settings cannot help. `isModelCallError(e)` checks by name and code, for code that may see two copies of byok.

```ts
import { isModelCallError } from '@addaix/byok';

try {
  await ask(prompt, { signal });
} catch (e) {
  if (isModelCallError(e)) showToPerson(e.message);
}
```

## Cost before a run

byok does the arithmetic and the wording; your app knows the shape of its run.

```ts
import { estimate, formatCost, modelChoice } from '@addaix/byok';

const model = modelChoice('anthropic', '');                       // the service's default
const figure = estimate({ inputWords: 90_000, outputTokens: 4_000 }, model);
`About ${figure.words} words, ${formatCost(figure.cost)}`;        // "... about $0.55" or "cost not estimated"
```

## Pictures

A prompt can be parts instead of text: words and pictures (frames of a video, a screenshot), sent in one user message, unchanged, as the AI SDK's own file parts with an image media type.

```ts
const answer = await ask([
  { type: 'text', text: 'What is happening in this frame?' },
  { type: 'file', data: base64Png, mediaType: 'image/png' },   // or bytes, or a URL
]);
```

A catalog model says whether it reads images (`vision: true`; every model in the default catalog does, and `visionModels(service)` lists them). When the chosen model cannot, the call fails at once, before any request, with `no_vision`; a custom model id is not known either way, so its call is sent and left to the service. An AI fuel endpoint (the `fuel/1` wire carries text only) refuses pictures the same way, and so does any `FuelSource` that does not set `parts: true`: such a source is handed the text alone, as before 0.4, so a source written for text prompts keeps working. **For `FuelSource` authors:** `ModelCall` now takes a `Prompt` (text or parts); a source keeps returning a text-only call (`TextModelCall`, `(prompt: string) => ...`) unless it sets `parts: true` and takes a `Prompt`. On automatic fuel the source is picked before the prompt is known, so a prompt with pictures that lands on a text-only source fails with `no_vision`; a host that sends pictures can pick `'key'` for that call (`makeModelCall(settings, { pick })`). `<ByokPanel needsVision />` marks the models that cannot read images in the model list.

What pictures cost: `imageTokens(service, sizes)` applies each service's published rule (`IMAGE_TOKEN_RULES`, approximate), and `imageTokens` in a usage adds them to the estimate.

```ts
const tokens = imageTokens('anthropic', frames.map(({ width, height }) => ({ width, height })));
estimate({ inputWords: 2_000, outputTokens: 500, imageTokens: tokens }, model);
```

## Where the settings live

byok reads its settings through one seam, `ByokSettings` (`catalog`, `values()`, `revealKey(service)`). Two wirings, neither of which changes byok:

| Wiring | What the app does |
|---|---|
| **Own** (default) | `createByokStore()`: plain values and keys in this browser, behind [zodal](https://github.com/i2mint/zodal) `DataProvider`s, under the `byok` namespace. Apps on one site that keep the default share the keys, so a person sets a key once; pass `namespace` to keep an app's own. |
| **Host section** | Mount byok's schema in your [zodal-dials](https://github.com/i2mint/zodal-dials) settings, `mountSection('ai', byokSchema())`, and hand byok your effective values: `fromSection({ effective: () => store.getState().effective, secrets, prefix: 'ai' })`. Keys stay in your secret backend under `ai.keys.<service>`. |

`adoptKeys` moves keys from an older place (an app's previous storage, or byok's own store when moving to a host section, with `sectionKeys({ secrets, prefix })` as the target) without overwriting a key already set.

Keys never enter the plain settings record, a form value, a log, the address or an error message, and reads give a masked `SecretRef`. What byok does not protect against: anyone with the unlocked device and browser profile, any script on the page, and any other page of the same site can read a key stored in this browser. Encrypting it in the same storage would not change that. Pass a different `secrets` backend (a server vault), with `where` saying where it keeps them, when keys must not live on the device.

## Services and models

Anthropic, OpenAI and Google out of the box (`CATALOG`), each with a short curated model list, most capable first. Pass your own `catalog` to offer fewer services or other models; set `customModels: true` on a service to send ids that are not in its list. Anthropic calls carry the header `anthropic-dangerous-direct-browser-access: true`, which Anthropic requires for a call from a web page with the person's own key. OpenAI calls ask OpenAI not to keep the request for later retrieval (`store: false`); OpenAI's own retention policy still applies.

For streaming or tool calling, take the AI SDK model and call the SDK yourself:

```ts
const { resolveModel, toModelCallError } = await import('@addaix/byok/call');
const { languageModel, providerOptions, service, model } = await resolveModel(settings);
// streamText({ model: languageModel, providerOptions, tools, ... }); map failures with toModelCallError(e, service, { model: model.id })
```

## Styling

The React parts ship **unstyled**: plain elements with stable class names, for your app's CSS. Without styles they look like bare browser controls, and in a dark theme the key field is a white box, so style at least the field and the buttons.

| Class | What it is |
| --- | --- |
| `byok-panel` | the whole `ByokPanel` |
| `byok-fuel` | the AI fuel section (a `fieldset`); each option is a `byok-choice` `label` holding a radio |
| `byok-field` (the key's also `byok-key-field`) | one labelled setting; its label is a `<label>`, or `byok-label` above the other keys |
| `byok-row` | a control and its buttons side by side |
| `byok-input`, `byok-select` | the key input, the service and model menus |
| `byok-masked` | the stand-in for a saved key |
| `byok-help`, `byok-error` | explanations (the "Get a key" link is an `a` inside one), failures (`role="alert"`) |
| `byok-button` with `byok-primary`, `byok-secondary`, `byok-link` or `byok-danger` | the default button |

The default button's states are attributes: `data-pressed` while held down; `data-pending`, `aria-busy` and `aria-disabled` while what it started runs. A `Button` you pass in replaces it, classes and all.

A starting point that follows the page's `color-scheme` and your theme's variables where you have them, with 44px targets:

```css
.byok-panel, .byok-field { display: grid; gap: 0.5rem; }
.byok-panel { gap: 1.25rem; }
.byok-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
.byok-input, .byok-select, .byok-button {
  min-height: 44px; font: inherit; border-radius: var(--radius, 6px);
  border: 1px solid var(--border, GrayText);
}
.byok-input, .byok-select { padding: 0 0.75rem; background: var(--background, Field); color: var(--foreground, FieldText); }
.byok-input { flex: 1 1 14rem; }
.byok-button { padding: 0 1rem; background: var(--secondary, ButtonFace); color: var(--secondary-foreground, ButtonText); cursor: pointer; }
.byok-primary { background: var(--primary, Highlight); color: var(--primary-foreground, HighlightText); }
.byok-link { border: 0; background: none; color: var(--primary, LinkText); text-decoration: underline; }
.byok-danger { color: var(--destructive, #c62828); }
.byok-button[data-pressed] { filter: brightness(0.9); }
.byok-button[data-pending] { opacity: 0.6; cursor: progress; }
.byok-help { margin: 0; font-size: 0.875rem; opacity: 0.8; }
.byok-help a { display: inline-block; padding: 0.75rem 0; color: var(--primary, LinkText); }
.byok-error { margin: 0; color: var(--destructive, #c62828); }
.byok-input:focus-visible, .byok-select:focus-visible, .byok-button:focus-visible { outline: 2px solid var(--ring, Highlight); outline-offset: 2px; }
```

If your theme's variables hold bare channels (`--primary: 222 47% 11%`, as some shadcn setups do), wrap them: `hsl(var(--primary))`. Check contrast in your own theme.

## Another language

Every word byok shows lives in one typed record, `DEFAULT_MESSAGES` (English). Pass `messages`, any subset, to `ByokPanel`, `KeyField`, `OtherKeys`, `modelCall` / `makeModelCall` and the wording helpers (`formatCost`, `sentWords`, `priceLine`); keys you leave out stay English. Type your translation as `Messages` and a missing key is a type error. A sentence may use `{name}`, `{model}` and the other placeholders its English default shows.

```tsx
import { checkMessages, DEFAULT_MESSAGES, sentenceFor, type Messages } from '@addaix/byok';
import { makeModelCall } from '@addaix/byok/call';
import { ByokPanel } from '@addaix/byok/react';
const fr = { 'panel.service': 'Service IA', 'key.save': 'Enregistrer la clé' /* … every key of DEFAULT_MESSAGES */ } satisfies Messages;
// `satisfies Messages` flags a missing or misspelt key. Spreading DEFAULT_MESSAGES first instead
// means "English for what I have not translated yet": a misspelt key is still flagged, only a
// missing one is not.
// A type cannot see the `{placeholders}` of a sentence: `checkMessages(fr)` lists the ones a
// translation writes that nothing fills (the person would see the braces) and the ones it leaves out.

<ByokPanel store={store} messages={fr} />
const ask = await makeModelCall(settings, { messages: fr });   // error sentences in French
sentenceFor('no_credit', { name: 'OpenAI' }, { messages: fr }); // or map ModelCallError.code yourself
```

Numbers follow a `locale` where you format them (`formatCost(cost, messages, { locale: 'fr-FR' })`, `sentWords({ ..., locale })`, `roundWords(n, { locale })`, `formatDollars(n, { locale })`): "0,48 $US", "92.000"; left out they stay English, never the machine's. The article before a service name is `article` on its `ServiceInfo` (`'an'` for "xAI"; a vowel rule is only the default), the order of the where/sent line is the one template `key.where_sent` (`'{where} {sent}'`), and a cancelled call's message is `call.cancelled`. A host that mounts the schema passes the same record, `byokSchema({ messages: fr })`, so the titles and help of its settings form are in the host's words too. Model labels and notes come from your `catalog`, so pass a translated one for those. `formatCost` now takes a second argument, so write `.map((c) => formatCost(c))`, not `.map(formatCost)`. Where a key is kept is the store's `where` (the own store's default text is `store.in_this_browser`). Numbers still use English grouping (`81,000`).

## Entries

| Import | Holds | Needs |
|---|---|---|
| `@addaix/byok` | schema, catalog, store, estimate, error types, AI fuel (`pickFuel`, `fuelLine`, `endpointSource`) | `zod` |
| `@addaix/byok/call` | `makeModelCall`, `modelCall`, `resolveModel`, `toModelCallError` | `ai` 7 (each service's client loads on first use) |
| `@addaix/byok/react` | `KeyField`, `OtherKeys`, `FuelField`, `ByokPanel` | `react` |

The design record (seams, defaults, what is deliberately not a seam) is [docs/seams.md](docs/seams.md).

## License

Apache-2.0
