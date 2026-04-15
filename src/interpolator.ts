// {{variable}} substitution. Pure, no IO.
//
// Supported expressions inside {{ ... }}:
//   - bare identifier: {{host}}            → variables["host"]
//   - env lookup:      {{$env.API_TOKEN}}  → process.env-like map lookup
//
// Missing variables raise InterpolationError with the exact key, so CLI error
// output can point at a typo immediately. We deliberately do not support
// fancier features (random, UUID, date, chained requests) — they're outside
// the minimum useful subset and the .http ecosystem has no standard for them.

export class InterpolationError extends Error {
  constructor(
    message: string,
    public readonly key: string,
  ) {
    super(message);
    this.name = 'InterpolationError';
  }
}

export interface InterpolationContext {
  variables: Record<string, string>;
  env: Record<string, string | undefined>;
}

const EXPR_RE = /\{\{\s*([^}]+?)\s*\}\}/g;

export function interpolate(input: string, ctx: InterpolationContext): string {
  return input.replace(EXPR_RE, (_whole, raw: string) => {
    const expr = raw.trim();
    if (expr.startsWith('$env.')) {
      const key = expr.slice('$env.'.length);
      const val = ctx.env[key];
      if (val == null) {
        throw new InterpolationError(
          `environment variable "${key}" is not set`,
          key,
        );
      }
      return val;
    }
    // Bare identifier.
    if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(expr)) {
      throw new InterpolationError(
        `invalid variable expression "${expr}"`,
        expr,
      );
    }
    if (!(expr in ctx.variables)) {
      throw new InterpolationError(
        `variable "${expr}" is not defined`,
        expr,
      );
    }
    return ctx.variables[expr] as string;
  });
}

/**
 * Convenience: interpolate every piece of a raw request in one call. Keeps
 * runner.ts free of string-munging.
 */
export function interpolateRequest<T extends {
  url: string;
  headers: Array<[string, string]>;
  body: string | null;
}>(
  req: T,
  ctx: InterpolationContext,
): { url: string; headers: Array<[string, string]>; body: string | null } {
  const url = interpolate(req.url, ctx);
  const headers = req.headers.map(
    ([k, v]) => [interpolate(k, ctx), interpolate(v, ctx)] as [string, string],
  );
  const body = req.body == null ? null : interpolate(req.body, ctx);
  return { url, headers, body };
}
