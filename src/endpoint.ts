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
 * sends no key and no byok setting. Cookies go only to an endpoint on the page's own site
 * (`credentials: 'same-origin'`), where they are the page's own login; another origin gets none.
 * The endpoint's own error words are never shown or kept: only its code. Its text answer is data:
 * a page parses or displays it as text, never as HTML. Plain `fetch`, no AI SDK: entry `@addaix/byok`.
 */
import { codeFor, plainError } from './errors';
import { resolveMessages, type MessagesInput } from './messages';
import type { FuelSource, FuelStatus, FuelUnit, SourceCallOptions } from './fuel';
import { isAbort, ModelCallError, type ModelCall, type ModelCallErrorCode } from './types';

/** The wire version this client speaks. */
export const FUEL_WIRE = 'fuel/1';

const CODES: ReadonlySet<string> = new Set<ModelCallErrorCode>([
  'no_key', 'bad_key', 'no_credit', 'rate_limit', 'model', 'busy', 'network', 'cut_off', 'declined', 'failed', 'no_source',
]);
const UNITS: ReadonlySet<string> = new Set<FuelUnit>(['usd', 'credits', 'none']);

export interface EndpointSourceOptions {
  /** The endpoint's base address: `/api/fuel` (a relay on the app's own site), `http://localhost:8080/fuel` (a helper on this machine). */
  url: string;
  /** What the person's choice stores (default `'endpoint'`); unique among an app's sources. */
  id?: string;
  /** How the page names it; default: the label the endpoint's hello gives, else the id. */
  label?: string;
  /** How long a hello may take before the endpoint counts as not answering (default 1500 ms). */
  probeTimeoutMs?: number;
  /** How long a hello's answer is reused (default 30 s); a failed call forgets it. */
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

/** Each JSON event of a server-sent event stream, as it arrives. Comment frames are skipped. */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const parse = (line: string): Record<string, unknown> | undefined => {
    if (!line.startsWith('data:')) return undefined;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return undefined;
    try {
      const value: unknown = JSON.parse(data);
      return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;
    } catch {
      return undefined;
    }
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = done ? '' : lines.pop()!;
      for (const line of lines) {
        const event = parse(line);
        if (event) yield event;
      }
      if (done) return;
    }
  } finally {
    reader.releaseLock();
  }
}

/** A number, or undefined. */
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** AI fuel from an endpoint speaking `fuel/1`. */
export function endpointSource(options: EndpointSourceOptions): FuelSource {
  const { url, id = 'endpoint', probeTimeoutMs = 1500, probeTtlMs = 30_000 } = options;
  const base = url.replace(/\/+$/, '');
  const fetcher = options.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
  let remembered: { status: FuelStatus; at: number } | undefined;
  const nameOf = () => options.label ?? (remembered?.status.label || id);

  async function hello(signal?: AbortSignal): Promise<FuelStatus> {
    const fallback = options.label ?? id;
    const { signal: bounded, done } = timed(probeTimeoutMs, signal);
    try {
      const res = await fetcher(`${base}/hello`, { signal: bounded, credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (!res.ok) return { ready: false, label: fallback, code: res.status === 402 ? 'no_credit' : 'no_source' };
      const fuel = ((await res.json()) as { fuel?: Record<string, unknown> } | null)?.fuel;
      if (!fuel || fuel.wire !== FUEL_WIRE) return { ready: false, label: fallback, code: 'no_source' };
      const label = options.label ?? (typeof fuel.label === 'string' && fuel.label.trim() ? fuel.label.trim() : fallback);
      const unit = typeof fuel.unit === 'string' && UNITS.has(fuel.unit) ? (fuel.unit as FuelUnit) : 'usd';
      const balance = num(fuel.balance);
      if (unit === 'credits' && balance !== undefined && balance <= 0) return { ready: false, label, code: 'no_credit' };
      return balance === undefined ? { ready: true, label, unit } : { ready: true, label, unit, balance };
    } catch {
      return { ready: false, label: fallback, code: 'no_source' };
    } finally {
      done();
    }
  }

  return {
    id,
    async probe({ signal, fresh = false } = {}) {
      if (!fresh && remembered && Date.now() - remembered.at < probeTtlMs) return remembered.status;
      const status = await hello(signal);
      remembered = { status, at: Date.now() };
      return status;
    },

    modelCall({ model, system, maxOutputTokens, onUsage, messages }: SourceCallOptions = {}): ModelCall {
      const fail = (code: ModelCallErrorCode, status?: number) => {
        remembered = undefined; // ask again next time
        return plainError(code, { name: nameOf() }, { model: model ?? '', status, messages });
      };
      return async (prompt, { signal } = {}) => {
        const body = {
          wire: FUEL_WIRE,
          prompt,
          ...(system ? { system } : {}),
          ...(model ? { model } : {}),
          ...(maxOutputTokens ? { maxOutputTokens: typeof maxOutputTokens === 'function' ? maxOutputTokens(prompt) : maxOutputTokens } : {}),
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
          throw fail('no_source');
        }
        if (!res.ok) {
          let said: { code?: unknown } = {};
          try {
            said = (await res.json()) as { code?: unknown };
          } catch {
            // no JSON: the status says it
          }
          if (typeof said.code === 'string' && CODES.has(said.code)) throw fail(said.code as ModelCallErrorCode, res.status);
          throw fail(res.status === 401 || res.status === 403 ? 'no_source' : codeFor(res.status, ''), res.status);
        }
        if (!res.body) throw fail('failed', res.status);
        let text = '';
        try {
          for await (const event of events(res.body)) {
            if (event.type === 'text-delta' && typeof event.delta === 'string') text += event.delta;
            else if (event.type === 'error') {
              // The endpoint's own words (errorText) are never shown: only its code.
              throw fail(typeof event.code === 'string' && CODES.has(event.code) ? (event.code as ModelCallErrorCode) : 'failed');
            } else if (event.type === 'finish') {
              const meta = (event.messageMetadata ?? {}) as Record<string, unknown>;
              const usage = (meta.usage ?? {}) as Record<string, unknown>;
              onUsage?.({
                inputTokens: num(usage.inputTokens) ?? 0,
                outputTokens: num(usage.outputTokens) ?? 0,
                cost: num(meta.cost),
                unit: remembered?.status.ready ? remembered.status.unit : undefined,
                fuel: id,
                model: typeof meta.model === 'string' ? meta.model : undefined,
              });
              const reason = event.finishReason ?? 'stop';
              if (reason === 'length') throw fail('cut_off');
              if (reason === 'content-filter') throw fail('declined');
              if (reason !== 'stop' || !text.trim()) throw fail('failed');
              return text;
            }
          }
        } catch (error) {
          if (error instanceof ModelCallError) throw error;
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

function cancelled(messages?: MessagesInput): DOMException {
  return new DOMException(resolveMessages(messages)['call.cancelled'], 'AbortError');
}
