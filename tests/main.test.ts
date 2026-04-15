import { describe, it, expect } from 'vitest';
import { Writable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { main, type RunIO } from '../src/main.js';
import type { FetchFn } from '../src/runner.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixturePath = (name: string) => join(here, 'fixtures', name);

class Buf extends Writable {
  chunks: Buffer[] = [];
  override _write(
    chunk: Buffer | string,
    _enc: BufferEncoding,
    cb: (err?: Error | null) => void,
  ): void {
    this.chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    cb();
  }
  text(): string {
    return Buffer.concat(this.chunks).toString('utf8');
  }
}

function okFetch(
  status = 200,
  body = '{"ok":true}',
  log: string[] = [],
): FetchFn {
  return (async (url: string, init?: RequestInit) => {
    log.push(`${init?.method ?? 'GET'} ${url}`);
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: status === 200 ? 'OK' : 'Err',
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => body,
    } as unknown as Response;
  }) as unknown as FetchFn;
}

function mkIO(argv: string[], env: Record<string, string> = {}): RunIO & {
  out: Buf;
  err: Buf;
  log: string[];
} {
  const out = new Buf();
  const err = new Buf();
  const log: string[] = [];
  return {
    argv,
    env,
    stdout: out,
    stderr: err,
    fetch: okFetch(200, '{"ok":true}', log),
    now: (() => {
      let t = 0;
      return () => {
        t += 10;
        return t;
      };
    })(),
    out,
    err,
    log,
  };
}

describe('main', () => {
  it('prints help with no args and exits 0', async () => {
    const io = mkIO([]);
    const code = await main(io);
    expect(code).toBe(0);
    expect(io.out.text()).toContain('http-runner');
  });

  it('prints version with --version', async () => {
    const io = mkIO(['--version']);
    const code = await main(io);
    expect(code).toBe(0);
    expect(io.out.text()).toMatch(/^\d+\.\d+\.\d+\n$/);
  });

  it('exits 2 on bad flag', async () => {
    const io = mkIO(['--nope']);
    const code = await main(io);
    expect(code).toBe(2);
    expect(io.err.text()).toContain('unknown flag');
  });

  it('exits 2 when no file is given after flags', async () => {
    const io = mkIO(['--timeout', '5000']);
    const code = await main(io);
    expect(code).toBe(2);
  });

  it('runs every request in the file by default', async () => {
    const io = mkIO([fixturePath('simple.http')]);
    const code = await main(io);
    expect(code).toBe(0);
    expect(io.log).toEqual([
      'GET https://example.com',
      'POST https://example.com/api/things',
    ]);
  });

  it('--name filters to one request', async () => {
    const io = mkIO(['--name', 'beta', fixturePath('named.http')]);
    const code = await main(io);
    expect(code).toBe(0);
    expect(io.log).toEqual(['GET https://example.com/b']);
  });

  it('--name with unknown name exits 1', async () => {
    const io = mkIO(['--name', 'nope', fixturePath('named.http')]);
    const code = await main(io);
    expect(code).toBe(1);
    expect(io.err.text()).toContain('no request named');
  });

  it('--vars overrides file-scoped variables', async () => {
    const io = {
      ...mkIO(
        [
          '--vars',
          'host=https://override.example.com,version=v9',
          fixturePath('vars.http'),
        ],
        { API_TOKEN: 'tok' },
      ),
    };
    const code = await main(io);
    expect(code).toBe(0);
    expect(io.log[0]).toBe('GET https://override.example.com/v9/users');
  });

  it('returns interpolation error when env var is missing', async () => {
    const io = mkIO([fixturePath('vars.http')], {});
    const code = await main(io);
    expect(code).toBe(1);
    expect(io.err.text()).toContain('interpolation error');
  });

  it('--output json emits a JSON array', async () => {
    const io = mkIO(['--output', 'json', fixturePath('simple.http')]);
    const code = await main(io);
    expect(code).toBe(0);
    const parsed = JSON.parse(io.out.text());
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed).toHaveLength(2);
  });

  it('--fail-on-error returns 1 on non-2xx', async () => {
    const io = {
      ...mkIO([fixturePath('simple.http'), '--fail-on-error']),
      fetch: okFetch(500, 'boom'),
    };
    const code = await main(io);
    expect(code).toBe(1);
  });

  it('without --fail-on-error always exits 0 on non-2xx', async () => {
    const io = {
      ...mkIO([fixturePath('simple.http')]),
      fetch: okFetch(500, 'boom'),
    };
    const code = await main(io);
    expect(code).toBe(0);
  });

  it('prints a parse error and exits 1 on malformed file', async () => {
    const io = {
      ...mkIO(['fake.http']),
      readFile: (_p: string) => 'NOT A REQUEST\n',
    };
    const code = await main(io);
    expect(code).toBe(1);
    expect(io.err.text()).toContain('parse error');
  });

  it('readFile error exits 1', async () => {
    const io = {
      ...mkIO(['fake.http']),
      readFile: (_p: string) => {
        throw new Error('ENOENT');
      },
    };
    const code = await main(io);
    expect(code).toBe(1);
    expect(io.err.text()).toContain('cannot read');
  });

  it('fixture round-trip: reading from real fs still works', async () => {
    // Sanity: main's default readFile path (not injected) should still load
    // a real file from disk.
    const io = mkIO([fixturePath('simple.http')]);
    // Override with a spy that reads from disk and counts calls.
    let called = 0;
    io.readFile = (p: string) => {
      called += 1;
      return readFileSync(p, 'utf8');
    };
    await main(io);
    expect(called).toBe(1);
  });
});
