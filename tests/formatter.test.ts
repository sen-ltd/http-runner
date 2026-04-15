import { describe, it, expect } from 'vitest';
import { format } from '../src/formatter.js';
import type { ResponseRecord } from '../src/runner.js';

const rec = (overrides: Partial<ResponseRecord> = {}): ResponseRecord => ({
  name: null,
  method: 'GET',
  url: 'https://example.com',
  requestHeaders: [],
  requestBody: null,
  ok: true,
  status: 200,
  statusText: 'OK',
  headers: [['content-type', 'application/json']],
  body: '{"ok":true}',
  durationMs: 42,
  error: null,
  ...overrides,
});

describe('formatter', () => {
  it('human output includes method, url, status, duration', () => {
    const out = format([rec()], { mode: 'human', color: false });
    expect(out).toContain('GET https://example.com');
    expect(out).toContain('200 OK');
    expect(out).toContain('(42ms)');
  });

  it('human output pretty-prints JSON bodies', () => {
    const out = format([rec()], { mode: 'human', color: false });
    expect(out).toContain('"ok": true');
  });

  it('human output shows error when request failed', () => {
    const out = format(
      [rec({ ok: false, status: 0, error: 'connect ECONNREFUSED' })],
      { mode: 'human', color: false },
    );
    expect(out).toContain('ERROR');
    expect(out).toContain('ECONNREFUSED');
  });

  it('human output with color includes ANSI escapes', () => {
    const out = format([rec()], { mode: 'human', color: true });
    // eslint-disable-next-line no-control-regex
    expect(/\x1b\[\d+m/.test(out)).toBe(true);
  });

  it('human output with --no-color has no ANSI escapes', () => {
    const out = format([rec()], { mode: 'human', color: false });
    // eslint-disable-next-line no-control-regex
    expect(/\x1b\[/.test(out)).toBe(false);
  });

  it('json output is valid JSON with one entry per response', () => {
    const out = format([rec(), rec({ url: 'https://example.com/2' })], {
      mode: 'json',
      color: false,
    });
    const parsed = JSON.parse(out);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].url).toBe('https://example.com');
    expect(parsed[1].url).toBe('https://example.com/2');
  });

  it('json output folds headers into an object', () => {
    const out = format([rec()], { mode: 'json', color: false });
    const parsed = JSON.parse(out);
    expect(parsed[0].headers).toEqual({ 'content-type': 'application/json' });
  });

  it('human output labels named requests', () => {
    const out = format([rec({ name: 'listUsers' })], {
      mode: 'human',
      color: false,
    });
    expect(out).toContain('[listUsers]');
  });
});
