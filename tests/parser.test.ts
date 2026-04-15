import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parse, ParseError } from '../src/parser.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) =>
  readFileSync(join(here, 'fixtures', name), 'utf8');

describe('parser', () => {
  it('parses a single bare request with no headers or body', () => {
    const { requests } = parse('GET https://example.com\n');
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      method: 'GET',
      url: 'https://example.com',
      headers: [],
      body: null,
      name: null,
    });
  });

  it('parses multiple requests separated by ###', () => {
    const { requests } = parse(fixture('simple.http'));
    expect(requests).toHaveLength(2);
    expect(requests[0]?.method).toBe('GET');
    expect(requests[0]?.headers).toEqual([['Accept', 'text/html']]);
    expect(requests[1]?.method).toBe('POST');
  });

  it('captures JSON body verbatim', () => {
    const { requests } = parse(fixture('simple.http'));
    expect(requests[1]?.body).toBe('{"name": "widget", "count": 3}');
  });

  it('captures headers in order', () => {
    const src = `GET https://example.com
X-One: 1
X-Two: 2
X-Three: 3
`;
    const { requests } = parse(src);
    expect(requests[0]?.headers).toEqual([
      ['X-One', '1'],
      ['X-Two', '2'],
      ['X-Three', '3'],
    ]);
  });

  it('collects file-scoped @variables', () => {
    const { variables } = parse(fixture('vars.http'));
    expect(variables).toEqual({
      host: 'https://api.example.com',
      version: 'v2',
    });
  });

  it('does NOT interpolate variables in the parser', () => {
    const { requests } = parse(fixture('vars.http'));
    expect(requests[0]?.url).toBe('{{host}}/{{version}}/users');
  });

  it('recognizes `# @name` markers', () => {
    const { requests } = parse(fixture('named.http'));
    expect(requests.map((r) => r.name)).toEqual(['alpha', 'beta', null]);
  });

  it('skips pure comment lines between requests', () => {
    const src = `# header-level comment
// another comment
GET https://example.com
`;
    const { requests } = parse(src);
    expect(requests).toHaveLength(1);
  });

  it('treats a body with blank lines as one body', () => {
    const src = `POST https://example.com
Content-Type: text/plain

line one

line three
`;
    const { requests } = parse(src);
    expect(requests[0]?.body).toBe('line one\n\nline three');
  });

  it('throws ParseError on a malformed request line', () => {
    expect(() => parse('NOT A REQUEST\n')).toThrow(ParseError);
  });

  it('throws ParseError on unknown HTTP method', () => {
    expect(() => parse('YEET https://example.com\n')).toThrow(/unknown HTTP method/);
  });

  it('throws ParseError on a malformed header', () => {
    const src = `GET https://example.com
this-has-no-colon
`;
    expect(() => parse(src)).toThrow(/Header: Value/);
  });

  it('handles CRLF line endings', () => {
    const src = 'GET https://example.com\r\nAccept: text/html\r\n';
    const { requests } = parse(src);
    expect(requests[0]?.headers).toEqual([['Accept', 'text/html']]);
  });

  it('allows a leading ### separator before the first request', () => {
    const src = `### First
GET https://example.com
`;
    const { requests } = parse(src);
    expect(requests).toHaveLength(1);
  });
});
