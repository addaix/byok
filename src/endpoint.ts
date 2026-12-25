/**
 * `endpointSource`: AI fuel from an endpoint that holds the credential itself, so the page sends
 * no key. A relay the app's operator runs, a helper on the person's own machine, a metered proxy:
 * byok does not care which, as long as it speaks the wire `fuel/1` (docs/endpoint.md):
 *
 * - `GET {url}/hello`: JSON whose `fuel` object says the wire, a label, the unit a run is counted
 *   in, and a balance when there is one.
 * - `POST {url}/complete` with `{ wire, prompt, system?, model?, maxOutputTokens? }`: the answer as
 *   an AI SDK UI message stream (server-sent events) of text parts, ending in `finish` or `error`.
 *
 * Who may call is the endpoint's business (an allowlist of pages, a login, a balance); the page
 * sends no key and no byok setting, but it does send the prompt, which may hold personal data.
 * Cookies go only to an endpoint on the page's own site (`credentials: 'same-origin'`), where they
 * are the page's own login; another origin gets none. The endpoint's own error words are never
 * shown or kept: only its code. Its label is shortened and its answer is data: a page parses or
 * displays it as text, never as HTML. Plain `fetch`, no AI SDK: entry `@addaix/byok`.
 */
import { cancelled, codeFor, plainError } from './errors';
import type { FuelAllowance, FuelSource, FuelStatus, PromptFuelSource, FuelUnit, FuelWindow, SourceCallOptions } from './fuel';
import type { MessagesInput } from './messages';
import { isAbort, ModelCallError, promptNonText, promptText, type ModelCall, type ModelCallErrorCode } from './types';

/** The wire version this client speaks. */
export const FUEL_WIRE = 'fuel/1';

/**
 * The codes an endpoint may send. The key codes (`no_key`, `bad_key`) are not among them: the page
 * holds no key for an endpoint, so they would send the person to fix something that is not there.
 */
const ENDPOINT_CODES: ReadonlySet<string> = new Set<ModelCallErrorCode>([
  'no_credit', 'rate_limit', 'model', 'busy', 'network', 'cut_off', 'declined', 'failed', 'no_source',
]);
const UNITS: ReadonlySet<string> = new Set<FuelUnit>(['usd', 'credits', 'none']);
/** Longest label taken from an endpoint (its text, shown on the page). */
export const MAX_LABEL_LENGTH = 40;

export interface EndpointSourceOptions {
  /** The endpoint's base address: `/api/fuel` (a relay on the app's own site), `http://localhost:8080/fuel` (a helper on this machine). */
  url: string;
  /** What the person's choice stores (default `'endpoint'`); unique among an app's sources. */
  id?: string;
  /** How the page names it; default: the label the endpoint's hello gives (shortened), else the id. */
  label?: string;
  /** How long a hello may take before the endpoint counts as not answering (default 1500 ms). */
  probeTimeoutMs?: number;
  /** How long a ready hello is reused (default 30 s). A hello that failed is never reused. */
  probeTtlMs?: number;
  /** Replaces the network (tests). */
  fetch?: typeof globalThis.fetch;
}

/** An abort signal that fires on `outer` or after `ms`, and a function to stop the timer. */
function timed(ms: number, outer?: AbortSignal): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const onOuter = () => controller.abort();
  outer?.addEventListener('abort', onOuter, { once: true });
  if (outer?.aborted) controller.abort();
  return { signal: controller.signal, done: () => (clearTimeout(timer), outer?.removeEventListener('abort', onOuter)) };
}

/** An event whose data is not JSON: the stream cannot be trusted past it. */
class BadEvent extends Error {}

/**
 * Each event of a server-sent event stream, as it arrives: the `data:` lines of one event joined,
 * parsed as JSON. Comment lines and `[DONE]` are skipped; lines end in LF, CRLF or CR. The reader is
 * cancelled when the caller stops early, so the endpoint sees the request closed.
 */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  let finished = false;
  const dispatch = (): Record<string, unknown> | undefined => {
    const text = data.join('\n');
    data = [];
    if (!text.trim() || text.trim() === '[DONE]') return undefined;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new BadEvent();
    }
    if (typeof value !== 'object' || value === null) throw new BadEvent();
    return value as Record<string, unknown>;
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      // A lone CR at the very end may be half of a CRLF: keep it for the next chunk.
      const lines = buffer.split(/\r\n|\r(?!$)|\n/);
      buffer = done ? '' : lines.pop()!;
      for (const raw of lines) {
        const line = raw.replace(/\r$/, '');
        if (line === '') {
          const event = dispatch();
          if (event) yield event;
        } else if (line.startsWith('data:')) {
          data.push(line.slice(line.startsWith('data: ') ? 6 : 5));
        } // other fields (event:, id:, retry:) and comments (":") are not used by this wire
      }
      if (done) {
        const event = dispatch(); // a last event without its blank line
        if (event) yield event;
        finished = true;
        return;
      }
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** A number, or undefined. */
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** An endpoint's label as the page may show it: no control characters, short. */
function cleanLabel(text: unknown): string | undefined {
  if (typeof text !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return undefined;
  return clean.length > MAX_LABEL_LENGTH ? `${clean.slice(0, MAX_LABEL_LENGTH - 1)}…` : clean;
}

/** The most windows an allowance may list, and the longest window name kept. */
const MAX_WINDOWS = 8;
const MAX_WINDOW_NAME = 24;

/**
 * The hello's `allowance`, checked: windows with a plain name and a share from 0 to 1; a window
 * that has reset since (`resetsAt` past) is left out, its figure no longer meaning anything.
 */
function cleanAllowance(value: unknown, now: number): FuelAllowance | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { asOf, windows } = value as { asOf?: unknown; windows?: unknown };
  if (!Array.isArray(windows)) return undefined;
  const kept: FuelWindow[] = [];
  for (const w of windows.slice(0, MAX_WINDOWS)) {
    if (!w || typeof w !== 'object') continue;
    const { window, used, resetsAt } = w as Record<string, unknown>;
    const share = num(used);
    if (typeof window !== 'string' || !/^[a-z0-9_]+$/.test(window) || window.length > MAX_WINDOW_NAME) continue;
    if (share === undefined) continue;
    const resets = num(resetsAt);
    if (resets !== undefined && resets * 1000 <= now) continue;
    kept.push({ window, used: Math.min(Math.max(share, 0), 1), ...(resets === undefined ? {} : { resetsAt: resets }) });
  }
  if (!kept.length) return undefined;
  const at = num(asOf);
  return at === undefined ? { windows: kept } : { asOf: at, windows: kept };
}

/** AI fuel from an endpoint speaking `fuel/1`. */
export function endpointSource(options: EndpointSourceOptions): PromptFuelSource {
  const { url, id = 'endpoint', probeTimeoutMs = 1500, probeTtlMs = 30_000 } = options;
  const base = url.replace(/\/+$/, '');
  const fetcher = options.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
  /** The last ready hello, and when; a failure clears it. */
  let ready: { status: Extract<FuelStatus, { ready: true }>; at: number } | undefined;
  /** The label last heard, kept for error sentences after `ready` is cleared. */
  let heard: string | undefined;
  /** The unit last heard, kept for the usage of calls made after `ready` is cleared. */
  let heardUnit: FuelUnit | undefined;
  let inFlight: Promise<FuelStatus> | undefined;
  let generation = 0; // a hello started before a failed call must not bring `ready` back
  let asked = 0; // hellos are numbered as they are sent
  let newestAnswered = 0; // an older one that lands after it does not change `ready`
  let heardFrom = 0; // the hello `heard` and `heardUnit` come from; a failure says neither
  const nameOf = () => options.label ?? heard ?? id;

  async function hello(number: number, signal?: AbortSignal): Promise<FuelStatus> {
    const fallback = nameOf();
    const { signal: bounded, done } = timed(probeTimeoutMs, signal);
    try {
      const res = await fetcher(`${base}/hello`, { signal: bounded, credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (!res.ok) return { ready: false, label: fallback, code: res.status === 402 ? 'no_credit' : 'no_source' };
      const fuel = ((await res.json()) as { fuel?: Record<string, unknown> } | null)?.fuel;
      if (!fuel || fuel.wire !== FUEL_WIRE) return { ready: false, label: fallback, code: 'no_source' };
      const said = cleanLabel(fuel.label);
      const label = options.label ?? said ?? heard ?? id;
      const unit = typeof fuel.unit === 'string' && UNITS.has(fuel.unit) ? (fuel.unit as FuelUnit) : 'usd';
      if (!signal?.aborted && number > heardFrom) {
        // Heard even when it says "no credit", or when a call failed meanwhile.
        heardFrom = number;
        heard = said ?? heard;
        heardUnit = unit;
      }
      const balance = num(fuel.balance);
      if (unit === 'credits' && balance !== undefined && balance <= 0) return { ready: false, label, code: 'no_credit' };
      const allowance = cleanAllowance(fuel.allowance, Date.now());
      return {
        ready: true,
        label,
        unit,
        ...(balance === undefined ? {} : { balance }),
        ...(allowance === undefined ? {} : { allowance }),
      };
    } catch {
      return { ready: false, label: fallback, code: 'no_source' };
    } finally {
      done();
    }
  }

  return {
    id,
    probe({ signal, fresh = false } = {}) {
      if (!fresh && ready && Date.now() - ready.at < probeTtlMs) return Promise.resolve(ready.status);
      // One hello at a time, shared by every caller that does not bring its own signal.
      if (!signal && inFlight) return inFlight;
      const started = generation;
      const number = ++asked;
      const answer = hello(number, signal).then((status) => {
        if (signal?.aborted || number < newestAnswered) return status; // a cancel is no answer
        newestAnswered = number;
        if (!status.ready) ready = undefined; // a failure is never reused
        else if (started === generation) ready = { status, at: Date.now() };
        return status;
      });
      if (!signal) {
        inFlight = answer;
        void answer.finally(() => {
          if (inFlight === answer) inFlight = undefined;
        });
      }
      return answer;
    },

    modelCall({ model, system, maxOutputTokens, onUsage, messages }: SourceCallOptions = {}): ModelCall {
      return async (prompt, { signal } = {}) => {
        const unit = ready?.status.unit ?? heardUnit; // what the person was told, when the call started
        const fail = (code: ModelCallErrorCode, status?: number) => {
          const name = nameOf();
          ready = undefined; // ask again next time
          generation += 1;
          return plainError(code, { name }, { model: model ?? '', status, messages });
        };
        // The fuel/1 wire carries text only: a prompt with pictures is refused here, at once,
        // rather than sent without them.
        // (Not `fail`: the source itself is fine, so its readiness stands.)
        if (promptNonText(prompt).length) throw plainError('no_vision', { name: nameOf() }, { model: model ?? '', messages });
        const words = promptText(prompt);
        let cap: number | undefined;
        try {
          cap = typeof maxOutputTokens === 'function' ? maxOutputTokens(words) : maxOutputTokens;
        } catch (error) {
          if (isAbort(error) || signal?.aborted) throw cancelled(messages);
          if (error instanceof ModelCallError) throw error;
          throw plainError('failed', { name: nameOf() }, { model: model ?? '', messages }); // not `fail`: the source is fine
        }
        const body = {
          wire: FUEL_WIRE,
          prompt: words,
          ...(system ? { system } : {}),
          ...(model ? { model } : {}),
          ...(maxOutputTokens ? { maxOutputTokens: cap } : {}),
        };
        let res: Response;
        try {
          res = await fetcher(`${base}/complete`, {
            method: 'POST',
            signal,
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
            body: JSON.stringify(body),
          });
        } catch (error) {
          if (isAbort(error) || signal?.aborted) throw cancelled(messages);
          throw fail('network'); // a dropped connection; a dead endpoint shows at the next hello
        }
        if (!res.ok) {
          let said: { code?: unknown } = {};
          try {
            said = (await res.json()) as { code?: unknown };
          } catch {
            // no JSON: the status says it
          }
          if (typeof said.code === 'string' && ENDPOINT_CODES.has(said.code)) throw fail(said.code as ModelCallErrorCode, res.status);
          const status = res.status;
          throw fail(status === 401 || status === 403 || status === 404 ? 'no_source' : codeFor(status, ''), status);
        }
        if (!res.body) throw fail('failed', res.status);
        let text = '';
        try {
          for await (const event of events(res.body)) {
            if (event.type === 'text-delta') {
              if (typeof event.delta !== 'string') throw fail('failed');
              text += event.delta;
            } else if (event.type === 'error') {
              // The endpoint's own words (errorText) are never shown: only its code.
              throw fail(typeof event.code === 'string' && ENDPOINT_CODES.has(event.code) ? (event.code as ModelCallErrorCode) : 'failed');
            } else if (event.type === 'finish') {
              const meta = (event.messageMetadata ?? {}) as Record<string, unknown>;
              const usage = (meta.usage ?? {}) as Record<string, unknown>;
              onUsage?.({
                inputTokens: num(usage.inputTokens) ?? 0,
                outputTokens: num(usage.outputTokens) ?? 0,
                cost: num(meta.cost),
                unit,
                fuel: id,
                model: typeof meta.model === 'string' ? meta.model : undefined,
              });
              const reason = event.finishReason ?? 'stop';
              if (reason === 'length') throw fail('cut_off');
              if (reason === 'content-filter') throw fail('declined');
              if (reason !== 'stop' || !text.trim()) throw fail('failed');
              return text; // leaving the loop cancels the rest of the stream
            }
          }
        } catch (error) {
          if (error instanceof ModelCallError) throw error;
          if (error instanceof BadEvent) throw fail('failed');
          if (isAbort(error) || signal?.aborted) throw cancelled(messages);
          throw fail('network');
        }
        // The stream ended without a finish: cut off on the way.
        if (signal?.aborted) throw cancelled(messages);
        throw fail('network');
      };
    },
  };
}
