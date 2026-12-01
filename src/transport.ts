/**
 * Transport-level policy: headers, envelope handling, error mapping and the
 * retry schedule. Resources never touch HTTP; they hand a path to
 * `Transport.get`, which owns all of this.
 */

import { APIConnectionError, PitchAPIError, RateLimitError, ServerError, errorClassFor } from "./errors";
import { VERSION } from "./version";

export const DEFAULT_BASE_URL = "https://api.pitchapi.dev";
export const API_PREFIX = "/v1";

// Statuses a GET may safely be replayed on. Everything else (400/401/403/404)
// is a deterministic client error and is surfaced immediately.
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface TransportOptions {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  fetch: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}

export type Query = Record<string, string | undefined>;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** True outside a browser, where setting `User-Agent` is allowed. */
function isServerRuntime(): boolean {
  return typeof (globalThis as { document?: unknown }).document === "undefined";
}

export function buildHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    "X-API-KEY": apiKey,
    Accept: "application/json",
  };
  // Browsers forbid overriding User-Agent; the API ignores the header there.
  if (isServerRuntime()) headers["User-Agent"] = `pitchapi-js/${VERSION}`;
  return headers;
}

export function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/**
 * Delay before the next attempt. Honours a server-provided `Retry-After`
 * exactly; otherwise exponential backoff with full jitter so retried clients
 * do not synchronise.
 */
export function backoffMs(attempt: number, retryAfter: number | undefined): number {
  if (retryAfter !== undefined) return retryAfter * 1000;
  const base = Math.min(2 ** attempt, 8);
  return Math.random() * base * 1000;
}

/**
 * Leave unset parameters out of the request entirely rather than sending them
 * empty: the API applies its own default (`status=played`, the latest season
 * with data) only when the key is absent, and rejects an empty `status`.
 */
export function buildQuery(params: Query | undefined): string {
  if (!params) return "";
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) qs.set(k, v);
  }
  const s = qs.toString();
  return s ? `?${s}` : "";
}

/** Return `data` on success, or throw the mapped error. */
export function unwrap(
  status: number,
  payload: unknown,
  requestId: string | undefined,
  retryAfter: number | undefined,
): unknown {
  if (status >= 200 && status < 300) {
    // 204 is the documented answer for a delete.
    if (status === 204) return undefined;
    if (payload !== null && typeof payload === "object" && "data" in payload) {
      return (payload as { data: unknown }).data;
    }
    // A 2xx without the envelope should not happen; surface it rather than
    // hand back a shape the types do not describe.
    throw new PitchAPIError("malformed success response: missing 'data' envelope", { status, requestId });
  }

  let code: string | undefined;
  let message = `HTTP ${status}`;
  if (payload !== null && typeof payload === "object" && "error" in payload) {
    const err = (payload as { error: unknown }).error;
    if (err !== null && typeof err === "object") {
      const e = err as { code?: unknown; message?: unknown };
      if (typeof e.code === "string") code = e.code;
      if (typeof e.message === "string") message = e.message;
    }
  }

  const Cls = errorClassFor(code, status);
  if (Cls === RateLimitError) {
    throw new RateLimitError(message, { code, status, requestId, retryAfter });
  }
  if (Cls === ServerError && code === undefined) message = `server error (HTTP ${status})`;
  throw new Cls(message, { code, status, requestId });
}

export class Transport {
  private readonly opts: TransportOptions;
  private readonly headers: Record<string, string>;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: TransportOptions) {
    this.opts = opts;
    this.headers = buildHeaders(opts.apiKey);
    this.sleep = opts.sleep ?? defaultSleep;
  }

  async get<T>(path: string, query?: Query, signal?: AbortSignal): Promise<T> {
    return this.send<T>("GET", path, undefined, query, signal);
  }

  async post<T>(path: string, body?: unknown, query?: Query, signal?: AbortSignal): Promise<T> {
    return this.send<T>("POST", path, body, query, signal);
  }

  async patch<T>(path: string, body?: unknown, query?: Query, signal?: AbortSignal): Promise<T> {
    return this.send<T>("PATCH", path, body, query, signal);
  }

  async delete<T>(path: string, signal?: AbortSignal): Promise<T> {
    return this.send<T>("DELETE", path, undefined, undefined, signal);
  }

  /**
   * One request, with the retry policy the method allows.
   *
   * A GET, PATCH or DELETE may be replayed on a 5xx or a dropped connection. A
   * POST may not: creating a webhook endpoint twice is two endpoints. It is
   * retried only on 429, where the server has explicitly said "try again".
   */
  private async send<T>(
    method: string,
    path: string,
    body: unknown,
    query?: Query,
    signal?: AbortSignal,
  ): Promise<T> {
    const url = this.opts.baseUrl + API_PREFIX + path + buildQuery(query);
    const replayable = method !== "POST";
    let attempt = 0;

    for (;;) {
      let response: Response;
      try {
        response = await this.fetchOnce(url, method, body, signal);
      } catch (err) {
        // A caller's own abort is final; a timeout or network failure is not.
        if (signal?.aborted) throw err;
        if (replayable && attempt < this.opts.maxRetries) {
          await this.sleep(backoffMs(attempt, undefined));
          attempt++;
          continue;
        }
        throw new APIConnectionError(`request failed: ${describe(err)}`, { cause: err });
      }

      const status = response.status;
      const retryAfter = parseRetryAfter(response.headers.get("Retry-After"));
      if (attempt < this.opts.maxRetries && RETRY_STATUSES.has(status) && (replayable || status === 429)) {
        await response.body?.cancel().catch(() => undefined);
        await this.sleep(backoffMs(attempt, retryAfter));
        attempt++;
        continue;
      }

      const requestId = response.headers.get("X-Request-ID") ?? undefined;
      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        // Absent or non-JSON body; unwrap reports it.
      }
      return unwrap(status, payload, requestId, retryAfter) as T;
    }
  }

  private async fetchOnce(
    url: string,
    method: string,
    body: unknown,
    signal: AbortSignal | undefined,
  ): Promise<Response> {
    const timeout = AbortSignal.timeout(this.opts.timeoutMs);
    const combined = signal ? anySignal([signal, timeout]) : timeout;
    const init: RequestInit = { method, headers: this.headers, signal: combined };
    if (body !== undefined) {
      init.headers = { ...this.headers, "Content-Type": "application/json" };
      init.body = JSON.stringify(body);
    }
    return this.opts.fetch(url, init);
  }
}

/** `AbortSignal.any` where available (Node 20+), a small polyfill otherwise. */
function anySignal(signals: AbortSignal[]): AbortSignal {
  const any = (AbortSignal as { any?: (s: AbortSignal[]) => AbortSignal }).any;
  if (any) return any(signals);
  const controller = new AbortController();
  for (const s of signals) {
    if (s.aborted) {
      controller.abort(s.reason);
      break;
    }
    s.addEventListener("abort", () => controller.abort(s.reason), { once: true });
  }
  return controller.signal;
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
