import { describe, it, expect } from 'vitest';
import { runRequest, type FetchFn } from '../src/runner.js';

function makeFetch(response: {
  status?: number;
  statusText?: string;
  headers?: Record<string, string>;
  body?: string;
}): FetchFn {
  return (async () => {
    const headers = new Headers(response.headers ?? {});
    return {
      ok:
        (response.status ?? 200) >= 200 && (response.status ?? 200) < 300,
      status: response.status ?? 200,
      statusText: response.statusText ?? 'OK',
      headers,
      text: async () => response.body ?? '',
    } as unknown as Response;
  }) as unknown as FetchFn;
}

describe('runner', () => {
  it('executes a GET and captures status/body/headers', async () => {
    const fetchFn = makeFetch({
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'text/plain' },
      body: 'hello',
    });
    const rec = await runRequest(
      {
        name: null,
        method: 'GET',
        url: 'https://example.com',
        headers: [],
        body: null,
      },
      { timeoutMs: 1000, fetch: fetchFn, now: (() => {
        let t = 0;
        return () => {
          t += 5;
          return t;
        };
      })() },
    );
    expect(rec.ok).toBe(true);
    expect(rec.status).toBe(200);
    expect(rec.body).toBe('hello');
    expect(rec.headers).toEqual([['content-type', 'text/plain']]);
    expect(rec.durationMs).toBeGreaterThan(0);
    expect(rec.error).toBeNull();
  });

  it('omits body on GET even if one is given', async () => {
    let sawBody: unknown = 'unset';
    const fetchFn = ((async (_url: string, init?: RequestInit) => {
      sawBody = init?.body;
      return {
        ok: true,
        status: 204,
        statusText: 'No Content',
        headers: new Headers(),
        text: async () => '',
      } as unknown as Response;
    }) as unknown) as FetchFn;
    await runRequest(
      {
        name: null,
        method: 'GET',
        url: 'https://example.com',
        headers: [],
        body: 'should not be sent',
      },
      { timeoutMs: 1000, fetch: fetchFn },
    );
    expect(sawBody).toBeUndefined();
  });

  it('sends body on POST', async () => {
    let sawBody: unknown = null;
    const fetchFn = ((async (_url: string, init?: RequestInit) => {
      sawBody = init?.body;
      return {
        ok: true,
        status: 201,
        statusText: 'Created',
        headers: new Headers(),
        text: async () => '',
      } as unknown as Response;
    }) as unknown) as FetchFn;
    await runRequest(
      {
        name: null,
        method: 'POST',
        url: 'https://example.com',
        headers: [],
        body: 'payload',
      },
      { timeoutMs: 1000, fetch: fetchFn },
    );
    expect(sawBody).toBe('payload');
  });

  it('captures errors from fetch without throwing', async () => {
    const fetchFn = (async () => {
      throw new Error('dns: NXDOMAIN');
    }) as unknown as FetchFn;
    const rec = await runRequest(
      {
        name: null,
        method: 'GET',
        url: 'https://nope',
        headers: [],
        body: null,
      },
      { timeoutMs: 1000, fetch: fetchFn },
    );
    expect(rec.ok).toBe(false);
    expect(rec.status).toBe(0);
    expect(rec.error).toBe('dns: NXDOMAIN');
  });

  it('records a non-2xx as ok=false', async () => {
    const rec = await runRequest(
      {
        name: null,
        method: 'GET',
        url: 'https://example.com',
        headers: [],
        body: null,
      },
      {
        timeoutMs: 1000,
        fetch: makeFetch({ status: 500, statusText: 'Internal Error' }),
      },
    );
    expect(rec.ok).toBe(false);
    expect(rec.status).toBe(500);
  });

  it('passes headers through to fetch', async () => {
    let sawHeaders: HeadersInit | undefined;
    const fetchFn = ((async (_url: string, init?: RequestInit) => {
      sawHeaders = init?.headers;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers(),
        text: async () => '',
      } as unknown as Response;
    }) as unknown) as FetchFn;
    await runRequest(
      {
        name: null,
        method: 'GET',
        url: 'https://example.com',
        headers: [['X-Custom', 'yes']],
        body: null,
      },
      { timeoutMs: 1000, fetch: fetchFn },
    );
    expect(sawHeaders).toEqual([['X-Custom', 'yes']]);
  });
});
