import { describe, it, expect } from 'vitest';
import {
  interpolate,
  interpolateRequest,
  InterpolationError,
} from '../src/interpolator.js';

const ctx = (
  variables: Record<string, string>,
  env: Record<string, string> = {},
) => ({ variables, env });

describe('interpolator', () => {
  it('replaces a bare variable', () => {
    expect(interpolate('{{host}}', ctx({ host: 'example.com' }))).toBe(
      'example.com',
    );
  });

  it('replaces multiple variables in one string', () => {
    expect(
      interpolate('{{a}}/{{b}}', ctx({ a: 'x', b: 'y' })),
    ).toBe('x/y');
  });

  it('tolerates whitespace inside the braces', () => {
    expect(interpolate('{{  host  }}', ctx({ host: 'h' }))).toBe('h');
  });

  it('reads $env.NAME from the env map', () => {
    expect(
      interpolate('{{$env.API_TOKEN}}', ctx({}, { API_TOKEN: 'secret' })),
    ).toBe('secret');
  });

  it('throws InterpolationError with the key when a variable is missing', () => {
    try {
      interpolate('{{nope}}', ctx({}));
      expect.fail('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(InterpolationError);
      expect((e as InterpolationError).key).toBe('nope');
    }
  });

  it('throws when an $env variable is missing', () => {
    expect(() => interpolate('{{$env.X}}', ctx({}))).toThrow(
      /environment variable "X"/,
    );
  });

  it('rejects invalid variable expressions', () => {
    expect(() => interpolate('{{ 1+2 }}', ctx({}))).toThrow(
      /invalid variable expression/,
    );
  });

  it('leaves text with no {{ }} untouched', () => {
    expect(interpolate('hello world', ctx({}))).toBe('hello world');
  });

  it('interpolateRequest substitutes url, headers and body together', () => {
    const req = {
      url: '{{host}}/users',
      headers: [['Authorization', 'Bearer {{token}}']] as [string, string][],
      body: '{"host":"{{host}}"}',
    };
    const out = interpolateRequest(
      req,
      ctx({ host: 'https://api.example.com', token: 't' }),
    );
    expect(out.url).toBe('https://api.example.com/users');
    expect(out.headers).toEqual([['Authorization', 'Bearer t']]);
    expect(out.body).toBe('{"host":"https://api.example.com"}');
  });
});
