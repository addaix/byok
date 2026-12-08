# The AI fuel wire, version 1 (`fuel/1`)

An endpoint that holds the credential itself (a relay the app's operator runs, a metered proxy, a helper on the person's own machine) is used by byok through `endpointSource({ url })`. The page sends no key. This page is the contract such an endpoint implements; the client is `src/endpoint.ts`.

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
- `label`: how the page names this fuel ("Team relay", "Credits").
- `unit`: what a run is counted in. `"usd"` (dollars charged to the person), `"credits"`, or `"none"`: this call is funded by something other than a per-call charge to the person (an operator's relay, a plan the person already has). Say `"none"` only when that is true; when you cannot tell, say `"usd"`.
- `balance` (optional): what is left, in the unit. A credits endpoint with a balance of 0 or less counts as `no_credit`.

A hello that fails, times out (1.5 s by default), answers 401/403, or has no `fuel` object counts as **not answering** (`no_source`); 402 counts as `no_credit`.

### `complete`

The request: `prompt` (the whole prompt), `system` (optional), `model` (optional: a **hint**; use it when you know it, else your default), `maxOutputTokens` (optional).

The answer is a stream of `data: <json>` events, ending with `data: [DONE]`:

```
data: {"type":"start"}
data: {"type":"text-start","id":"t"}
data: {"type":"text-delta","id":"t","delta":"Hello"}
data: {"type":"text-end","id":"t"}
data: {"type":"finish","finishReason":"stop","messageMetadata":{"model":"m-1","usage":{"inputTokens":40,"outputTokens":5},"cost":0.002}}
data: [DONE]
```

- `finish.finishReason`: `stop` (the answer is complete), `length` (cut off at the cap: refused as `cut_off`), `content-filter` (`declined`), anything else (`failed`). Left out means `stop`.
- `finish.messageMetadata` (optional): which `model` answered, `usage` in tokens, `cost` in the hello's unit. byok passes them to `onUsage`.
- Comment lines (`: working`) keep a long answer open through proxies; they are ignored.
- On failure after the stream started: `{"type":"error","errorText":"…","code":"rate_limit"}`. Before it started: a non-200 status with JSON `{ "error": "…", "code": "…" }`.

## Rules

- **Errors use byok's codes** (`ModelCallErrorCode`: `rate_limit`, `no_credit`, `busy`, `model`, `failed`, …). The client **never shows or keeps** `errorText` or `error`: only the code becomes a sentence. Without a code, the HTTP status is read as for a service (`429` → `rate_limit`, `5xx` → `busy`), except `401`/`403`, which mean `no_source` (this page may not use the endpoint: a set-up matter, not a bad key).
- **A stream that ends without `finish`** is `network`: never half an answer.
- **Cancel is the client closing the request.** The endpoint stops the work, and does not charge past that point.
- **Who may call is the endpoint's business**: an allowlist of page origins, the site's own login, a balance. The page sends no secret and no byok setting. Cookies go only to an endpoint on the page's own site (`credentials: 'same-origin'`), where they are the page's own login.
- **The answer is data.** A page parses it or shows it as text, never as HTML.
- **Not in version 1**: tools, images, message history, sampling controls. An app that needs those calls a service with a key (`resolveModel`).

## A minimal endpoint (Node, an API key held on the server)

```ts
import { streamText } from 'ai';
import { anthropic } from '@ai-sdk/anthropic'; // reads ANTHROPIC_API_KEY on the server

app.get('/api/fuel/hello', (_req, res) => res.json({ fuel: { wire: 'fuel/1', label: 'Team relay', unit: 'none' } }));
app.post('/api/fuel/complete', async (req, res) => {
  if (!allowed(req)) return res.status(403).json({ error: 'not allowed', code: 'no_source' });
  const { prompt, system } = req.body;
  const result = streamText({ model: anthropic('claude-haiku-5-5'), prompt, system, abortSignal: abortedWhenClosed(req) });
  result.pipeUIMessageStreamToResponse(res, { messageMetadata: ({ part }) => (part.type === 'finish' ? { usage: part.totalUsage } : undefined) });
});
```

The operator's key, its spend and who may use it stay on the server, under the operator's agreement with the service.
