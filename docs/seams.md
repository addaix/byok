# Seams and surfaces

The boundaries byok v1 commits to. Later work adds at one of these; it does not move them.

## Seam table

| # | Seam | Who it is for | v1 default (no new dependency) | Replacement it was declared for |
|---|---|---|---|---|
| 1 | `settings` (`ByokSettings`): where byok reads the services offered, the choice of service and model, and the key | the end user, through the host | `createByokStore()`: byok's own store in this browser, namespace `byok` | a host section mounted with zodal-dials `mountSection`, read with `fromSection` over the host's effective values |
| 2 | `secrets` (`SecretBackend`): where keys are kept | the end user, indirectly | `deviceSecretBackend()`: this browser's storage through `@zodal/store-localstorage` | zodal-dials `providerSecretBackend` (same contract, not yet on npm: i2mint/zodal#23); a server vault over `@zodal/store-http` when keys must follow a person between devices |
| 3 | `catalog`: the services offered, their models and prices, whether custom model ids are sent | the developer | `CATALOG`: Anthropic, OpenAI, Google with short curated lists | each app's own list (apps already differ on defaults, on which services they offer, and on typed model ids). It travels with the settings, so the page and the call read the same list. |
| 4 | `fuel`: AI fuel sources tried before the person's key (`createByokStore({ fuel })`, `fromSection({ fuel })`), and the person's choice among them, the setting `fuel.source` (`auto`, `key` or a source's id) | the developer (which sources, in what order); the person (the choice) | `[]`: the person's own key, byok as it was; `auto` when there are sources | `endpointSource({ url })` over the public wire `fuel/1` ([endpoint.md](endpoint.md)): an operator's relay with its own key, a metered credits proxy, a helper on the person's machine ([tokwallet](https://github.com/addaix/tokwallet), whose caps arrive as `allowance` windows named `day`, `month`…). Any object with `id`, `probe`, `modelCall` (`FuelSource`). |
| 5 | `messages`: every word the panel, the errors and the cost lines show | the host (its interface language) | `DEFAULT_MESSAGES` (English), merged under the host's partial record | the host's own message catalogue |

`config` (the `DataProvider` under the own store's plain values), `namespace` (which storage keys the own store uses), `fetch` (the transport, for tests) and the `Button` slot of the React parts (default `DefaultButton`: pressed on pointerdown, pending with `aria-busy` / `aria-disabled`, ignores repeat presses; replaced by the app's own button, or `@zodal/ui`'s `usePress` once published) are parameters too, but they are the storage seam, a test seam and a styling slot, not product boundaries. (`Button` was row 4 until 0.2, when AI fuel took the row: five is the table's ceiling.)

**AI fuel, what is not a seam.** The wire `fuel/1` (one public schema, written directly); the endpoint's address (a value the app passes); the order of fallback (the order of the list); the picker's rule (a chosen source never falls back to a key; `auto` takes the first that answers, then the key, and picks once per `makeModelCall`); the caps (the endpoint's, keyed by `Origin`). Seam candidates, not built: streaming text to the caller (`onText`), and a `LanguageModel` from a source for tool calling.

**Not built: the "both" wiring** (byok's own store layered under a host section, so a key set once is overridable per app). The host's dials cascade can do it once a consumer needs it; `adoptKeys` already moves keys between the two places.

## Not seams, on purpose

- **How a service is called.** The AI SDK is already the provider abstraction. One driver file per service (`src/services/`), registered in a plain object in `call.ts`; adding a service is a driver, a line, and a catalog entry.
- **The error sentences.** Fixed per language, written once (`DEFAULT_MESSAGES` in `src/messages.ts`, replaceable whole by a host), so no service text (which can quote the key) ever reaches a person.
- **A fuel registry.** Sources are a plain list of objects; there is no plugin loader.
- **A capability registry.** v1 has one capability, `text` (a language model). Its keys are named per capability (`text.service`, `text.model`), so a second one (speech, voice, search) is an ADD of `<capability>.service` / `.model` keys, sharing the per-service `keys.<service>`.
- **Field order and labels.** In the schema's `.meta()`, read by `@zodal/dials-ui`'s `toSettingsForm`.

## Structural types shared with zodal-dials

`SecretRef`, `SecretBackend`, `makeSecretRef` and `isSecretRef` match `@zodal/dials-core` field for field, so a dials backend is accepted as is. They are declared in `src/types.ts` because the dials version that has the browser backend is not on npm yet. Once it is, they become re-exports and `deviceSecretBackend` wraps `providerSecretBackend`; no caller changes.

## Surfaces

| Surface | v1 | Would it change the core? |
|---|---|---|
| TS library (three entries: `@addaix/byok`, `@addaix/byok/call`, `@addaix/byok/react`; `ai` 7 is an optional peer, needed by `@addaix/byok/call` only) | built | n/a |
| React panel / key field | built (`@addaix/byok/react`) | no: props in, callbacks out; the store is a parameter |
| Agent skill | not yet | no: every operation has a name a stranger can be told (set a key, pick a model, estimate, call) |
| CLI / MCP / HTTP | not applicable | byok is a browser component; a server-side twin would hold keys in a vault behind the same `SecretBackend` |

## v1 is done when

`npm run ci-local` passes, including the smoke test in `test/call.test.ts` ("v1 smoke"): a fresh own store, a key set, a model call that returns text through a fake transport.
