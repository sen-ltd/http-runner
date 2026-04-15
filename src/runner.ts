// Executes a single interpolated request and returns a normalized record.
// The actual `fetch` is injected so tests don't touch the network. In
// production, main.ts passes the built-in global `fetch` (Node 20+).

export interface ExecutedRequest {
  name: string | null;
  method: string;
  url: string;
  requestHeaders: Array<[string, string]>;
  requestBody: string | null;
}

export interface ResponseRecord extends ExecutedRequest {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  body: string;
  /** Wall-clock duration in milliseconds. */
  durationMs: number;
  /** Populated when fetch throws (DNS, TLS, aborted, etc.). */
  error: string | null;
}

export type FetchFn = typeof fetch;

export interface RunOptions {
  timeoutMs: number;
  fetch: FetchFn;
  now?: () => number;
}

export interface InterpolatedRequest {
  name: string | null;
  method: string;
  url: string;
  headers: Array<[string, string]>;
  body: string | null;
}

export async function runRequest(
  req: InterpolatedRequest,
  opts: RunOptions,
): Promise<ResponseRecord> {
  const now = opts.now ?? (() => Date.now());
  const start = now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);

  const base: ExecutedRequest = {
    name: req.name,
    method: req.method,
    url: req.url,
    requestHeaders: req.headers,
    requestBody: req.body,
  };

  try {
    const init: RequestInit = {
      method: req.method,
      headers: req.headers,
      signal: controller.signal,
    };
    // Only attach a body for methods that can carry one; fetch throws on
    // GET/HEAD with a body.
    if (
      req.body != null &&
      req.method !== 'GET' &&
      req.method !== 'HEAD'
    ) {
      init.body = req.body;
    }

    const res = await opts.fetch(req.url, init);
    const text = await res.text();
    const headers: Array<[string, string]> = [];
    res.headers.forEach((value, key) => headers.push([key, value]));

    const end = now();
    return {
      ...base,
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      headers,
      body: text,
      durationMs: end - start,
      error: null,
    };
  } catch (e) {
    const end = now();
    const message =
      e instanceof Error
        ? controller.signal.aborted
          ? `timeout after ${opts.timeoutMs}ms`
          : e.message
        : String(e);
    return {
      ...base,
      ok: false,
      status: 0,
      statusText: '',
      headers: [],
      body: '',
      durationMs: end - start,
      error: message,
    };
  } finally {
    clearTimeout(timer);
  }
}
