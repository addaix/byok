# The AI fuel wire, version 1 (`fuel/1`)

An endpoint that holds the credential itself (a relay the app's operator runs, a metered proxy, a helper on the person's own machine) is used by byok through `endpointSource({ url })`. The page sends no key, but it does send the prompt and the system prompt, which may hold personal data: they go to whatever answers at that address (for a `localhost` address, whatever process listens on that port), and a host covers that flow in its own privacy notice. This page is the contract such an endpoint implements; the client is `src/endpoint.ts`.

## Two requests

| Request | Body | Answer |
|---|---|---|
| `GET {url}/hello` | none | `200` JSON with a `fuel` object (below). Other fields are ignored, so an existing service only adds a key. |
| `POST {url}/complete` | JSON `{ wire: "fuel/1", prompt, system?, model?, maxOutputTokens? }` | `200` `text/event-stream`: the [AI SDK UI message stream](https://ai-sdk.dev/docs/ai-sdk-ui/stream-protocol) v1, text parts only (below). |

### `hello`

```json
{ "fuel": { "wire": "fuel/1", "label": "Team relay", "unit": "none", "balance": 212 } }
```

- `wire`: exactly `"fuel/1"`; anything else counts as not answering.
- `label`: how the page names this fuel ("Team relay", "Credits"). It is the endpoint's own text: byok drops control characters and keeps at most 40 characters, and a host that knows the name better passes `label` to `endpointSource`.
- `unit`: what a run is counted in. `"usd"` (dollars charged to the person), `"credits"`, or `"none"`: this call is funded by something other than a per-call charge to the person such as an operator's relay or a flat allowance. It is a claim the endpoint makes about its own users; say `"none"` only when that is true; when you cannot tell, say `"usd"`.
- `balance` (optional): what is left, in the unit. A credits endpoint with a balance of 0 or less counts as `no_credit`.
- `allowance` (optional): how much of a plan's usage windows is used, as the endpoint last heard it: `{ "asOf": 1796846078, "windows": [{ "window": "seven_day", "used": 0.42, "resetsAt": 1797292800 }] }`. `window` is a lowercase name (a plan's `seven_day`, `five_hour`…; a cap's calendar `hour`, `day`, `week`, `month`, which byok names "today's allowance" and so on), `used` a share from 0 to 1, `resetsAt` and `asOf` Unix seconds. byok drops a window that has reset since, and shows the one closest to its limit beside the fuel ("included, no extra spend · 42% of this week's allowance used"), so a person choosing between several plans can see which has room. It is information, never a gate: an endpoint refuses with `rate_limit` when a window is full.

A hello that fails, times out (1.5 s by default), answers anything but 200, or has no `fuel` object counts as **not answering** (`no_source`); 402 counts as `no_credit`. byok keeps a ready hello for 30 s and never keeps a failed one.

### `complete`

The request: `prompt` (the whole prompt, as text: `fuel/1` carries no pictures, so byok refuses a prompt with pictures with `no_vision` before it reaches the endpoint, and joins the text parts of any other prompt), `system` (optional), `model` (optional: a **hint**; use it when you know it, else your default), `maxOutputTokens` (optional).

The answer is a stream of server-sent events, each a JSON object on `data:` lines (several `data:` lines of one event are joined, as the format says), ending with `data: [DONE]`:

```
data: {"type":"start"}
data: {"type":"text-start","id":"t"}
data: {"type":"text-delta","id":"t","delta":"Hello"}
data: {"type":"text-end","id":"t"}
data: {"type":"finish","finishReason":"stop","messageMetadata":{"model":"m-1","usage":{"inputTokens":40,"outputTokens":5},"cost":0.002}}
data: [DONE]
```

- `finish.finishReason` (send it): `stop` (the answer is complete), `length` (cut off at the cap: refused as `cut_off`), `content-filter` (`declined`), anything else (`failed`). Left out reads as `stop`, for hand-written endpoints; do not rely on it.
- An event whose data is not JSON fails the call (`failed`): byok never returns an answer with a piece missing.
- `finish.messageMetadata` (optional): which `model` answered, `usage` in tokens, `cost` in the hello's unit. byok passes them to `onUsage`.
- Comment lines (`: working`) keep a long answer open through proxies; they are ignored.
- On failure after the stream started: `{"type":"error","errorText":"…","code":"rate_limit"}`. Before it started: a non-200 status with JSON `{ "error": "…", "code": "…" }`.

## Rules

- **Errors use byok's codes**: `no_credit`, `rate_limit`, `model`, `busy`, `network`, `cut_off`, `declined`, `failed`, `no_source`. The key codes (`no_key`, `bad_key`) are not among them: the page holds no key for an endpoint. The client **never shows or keeps** `errorText` or `error`: only the code becomes a sentence. Without a known code, the HTTP status is read as for a service (`429` → `rate_limit`, `5xx` → `busy`), except `401`/`403`/`404`, which mean `no_source` (this page may not use the endpoint, or the address is wrong: a set-up matter). A request that never reached the endpoint is `network`.
- **A stream that ends without `finish`** is `network`: never half an answer.
- **Cancel is the client closing the request.** byok closes it when the person cancels and whenever it stops reading early (after `finish`, after an `error`, on a broken event). The endpoint stops the work, and does not charge past that point.
- **Who may call is the endpoint's business, and it must decide**: the site's own login, a balance, an allowlist of page origins. An endpoint that answers anyone is an open proxy on whatever pays for it. The page sends no secret and no byok setting. Cookies go only to an endpoint on the page's own site (`credentials: 'same-origin'`), where they are the page's own login.
- **`complete` MUST check the `Origin` header against its own list and MUST refuse a body that is not `application/json`.** Any web page can send a simple cross-site POST (`text/plain`, no preflight) to any address, `localhost` included; a JSON content type forces the browser's preflight, and the `Origin` check refuses the rest. A cookie-authenticated relay needs the same check against cross-site requests.
- **The answer is data.** A page parses it or shows it as text, never as HTML.
- **Not in version 1**: tools, images, message history, sampling controls. An app that needs those calls a service with a key (`resolveModel`).

## An endpoint on the person's own machine

A helper listening on `localhost` is another origin than the page, so it answers CORS itself: on the hello, `Access-Control-Allow-Origin` with the page's origin (from its list); on the `complete` preflight, the same plus `Access-Control-Allow-Methods: POST`, `Access-Control-Allow-Headers: content-type`, and `Access-Control-Allow-Private-Network: true` (Chrome asks before a public page reaches a local address, and may also ask the person). An `https` page reaching `http://localhost` works in Chrome and Firefox, which treat `localhost` as secure; Safari blocks it as mixed content, so there a helper needs `https` on `localhost` or the page falls back to another fuel.

What such a helper may spend depends on the provider's terms, not only on whose computer it runs on: local models and the person's own API key are the simplest cases (two providers limit their API to professional use), while several providers restrict which software may spend a subscription, even its owner's. [What each provider's terms allow](research/provider-terms.md) lists them, with quotes and dates.

## A wallet on the person's own machine

[tokwallet](https://github.com/addaix/tokwallet) (Python) is a ready endpoint of this kind for one person's own pages: `python -m tokwallet serve` answers on `http://127.0.0.1:8791/fuel` for the origins its owner's grants list, spends the source the grant names (a subscription through its official CLI, for instance), counts each call against the grant's caps before it runs, and reports each cap's use as an `allowance` window (`day`, `month`…). A page lists it like any endpoint: `endpointSource({ id: 'wallet', url: 'http://127.0.0.1:8791/fuel' })`.

## A minimal endpoint (Node, an API key held on the server)

```ts
import { streamText } from 'ai';
import { anthropic } from '@ai-sdk/anthropic'; // reads ANTHROPIC_API_KEY on the server

app.get('/api/fuel/hello', (_req, res) => res.json({ fuel: { wire: 'fuel/1', label: 'Team relay', unit: 'none' } }));
app.post('/api/fuel/complete', async (req, res) => {
  if (!allowed(req)) return res.status(403).json({ error: 'not allowed', code: 'no_source' }); // required: the site's login and the Origin
  const { prompt, system } = req.body;
  const result = streamText({ model: anthropic('claude-haiku-5-5'), prompt, system, abortSignal: abortedWhenClosed(req) });
  result.pipeUIMessageStreamToResponse(res, { messageMetadata: ({ part }) => (part.type === 'finish' ? { usage: part.totalUsage } : undefined) });
});
```

`allowed(req)` is not optional: without it the relay is an open proxy on the operator's key, and the operator answers for every use under its own agreement with the service. The key, its spend and who may use it stay on the server. `unit: 'none'` is the operator's claim about its own users.
