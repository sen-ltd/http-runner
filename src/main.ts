#!/usr/bin/env node
// CLI entry point. IO is injectable so tests drive the same code path a real
// `node dist/main.js` invocation would.

import { readFileSync } from 'node:fs';
import { parse, ParseError } from './parser.js';
import { interpolateRequest, InterpolationError } from './interpolator.js';
import { runRequest, type ResponseRecord, type FetchFn } from './runner.js';
import { format, type OutputMode } from './formatter.js';

const VERSION = '0.1.0';

const HELP = `http-runner ${VERSION} — run .http files from the command line.

Usage:
  http-runner [options] <file.http>

Options:
  --name NAME             only run the request named "# @name NAME"
  --vars KEY=VAL,K=V      override variables (comma-separated)
  --timeout MS            per-request timeout in ms (default 10000)
  --output human|json     output format (default human)
  --no-color              disable ANSI color in human output
  --fail-on-error         exit 1 on any non-2xx response (default: always 0)
  -h, --help              show this help
  -V, --version           show version

Exit codes:
  0 success
  1 request failure (with --fail-on-error) or parse/interpolation error
  2 bad arguments

Example .http file:
  @host = https://api.example.com

  ### Get users
  # @name listUsers
  GET {{host}}/users
  Accept: application/json

  ### Create user
  POST {{host}}/users
  Content-Type: application/json

  {"name": "Alice"}
`;

export interface RunIO {
  argv: string[];
  env: Record<string, string | undefined>;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
  fetch?: FetchFn;
  now?: () => number;
  readFile?: (path: string) => string;
}

interface ParsedArgs {
  file: string | null;
  name: string | null;
  varOverrides: Record<string, string>;
  timeoutMs: number;
  output: OutputMode;
  color: boolean;
  failOnError: boolean;
  help: boolean;
  version: boolean;
}

function emptyArgs(): ParsedArgs {
  return {
    file: null,
    name: null,
    varOverrides: {},
    timeoutMs: 10_000,
    output: 'human',
    color: true,
    failOnError: false,
    help: false,
    version: false,
  };
}

function parseArgs(
  argv: string[],
): { ok: true; args: ParsedArgs } | { ok: false; error: string } {
  const a = emptyArgs();
  if (argv.length === 0) {
    a.help = true;
    return { ok: true, args: a };
  }

  let i = 0;
  const next = (flag: string): string => {
    const v = argv[i + 1];
    if (v == null) throw new Error(`${flag} needs a value`);
    i += 1;
    return v;
  };

  try {
    while (i < argv.length) {
      const cur = argv[i] as string;
      switch (cur) {
        case '-h':
        case '--help':
          a.help = true;
          break;
        case '-V':
        case '--version':
          a.version = true;
          break;
        case '--name':
          a.name = next(cur);
          break;
        case '--vars': {
          const raw = next(cur);
          for (const pair of raw.split(',')) {
            if (pair === '') continue;
            const eq = pair.indexOf('=');
            if (eq < 0) {
              return {
                ok: false,
                error: `--vars entries must be KEY=VALUE, got "${pair}"`,
              };
            }
            const k = pair.slice(0, eq).trim();
            const v = pair.slice(eq + 1);
            if (k === '') {
              return { ok: false, error: `--vars empty key in "${pair}"` };
            }
            a.varOverrides[k] = v;
          }
          break;
        }
        case '--timeout': {
          const v = next(cur);
          const n = Number(v);
          if (!Number.isFinite(n) || n <= 0) {
            return { ok: false, error: `--timeout must be > 0, got "${v}"` };
          }
          a.timeoutMs = Math.floor(n);
          break;
        }
        case '--output': {
          const v = next(cur);
          if (v !== 'human' && v !== 'json') {
            return {
              ok: false,
              error: `--output must be human|json, got "${v}"`,
            };
          }
          a.output = v;
          break;
        }
        case '--no-color':
          a.color = false;
          break;
        case '--fail-on-error':
          a.failOnError = true;
          break;
        default:
          if (cur.startsWith('-')) {
            return { ok: false, error: `unknown flag: ${cur}` };
          }
          if (a.file != null) {
            return {
              ok: false,
              error: `only one input file supported (already got "${a.file}")`,
            };
          }
          a.file = cur;
      }
      i += 1;
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  return { ok: true, args: a };
}

export async function main(io: RunIO): Promise<number> {
  const parsed = parseArgs(io.argv);
  if (!parsed.ok) {
    io.stderr.write(`error: ${parsed.error}\n`);
    io.stderr.write('try --help\n');
    return 2;
  }
  const args = parsed.args;

  if (args.help) {
    io.stdout.write(HELP);
    return 0;
  }
  if (args.version) {
    io.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (args.file == null) {
    io.stderr.write('error: no .http file given\n');
    io.stderr.write('try --help\n');
    return 2;
  }

  // Load source.
  let source: string;
  try {
    source = (io.readFile ?? defaultReadFile)(args.file);
  } catch (e) {
    io.stderr.write(
      `error: cannot read ${args.file}: ${e instanceof Error ? e.message : String(e)}\n`,
    );
    return 1;
  }

  // Parse.
  let file;
  try {
    file = parse(source);
  } catch (e) {
    if (e instanceof ParseError) {
      io.stderr.write(`parse error: ${e.message}\n`);
      return 1;
    }
    throw e;
  }

  // Merge variables: file-scoped < --vars override.
  const variables = { ...file.variables, ...args.varOverrides };
  const ctx = { variables, env: io.env };

  // Filter by --name.
  let requests = file.requests;
  if (args.name != null) {
    const name = args.name;
    requests = requests.filter((r) => r.name === name);
    if (requests.length === 0) {
      io.stderr.write(`error: no request named "${args.name}"\n`);
      return 1;
    }
  }

  if (requests.length === 0) {
    io.stderr.write('error: no requests found in file\n');
    return 1;
  }

  // Interpolate and run.
  const fetchFn: FetchFn =
    io.fetch ?? (globalThis.fetch as FetchFn | undefined) ?? missingFetch;
  const runOpts = {
    timeoutMs: args.timeoutMs,
    fetch: fetchFn,
    ...(io.now ? { now: io.now } : {}),
  };

  const responses: ResponseRecord[] = [];
  for (const raw of requests) {
    let interpolated;
    try {
      interpolated = interpolateRequest(raw, ctx);
    } catch (e) {
      if (e instanceof InterpolationError) {
        io.stderr.write(`interpolation error (line ${raw.line}): ${e.message}\n`);
        return 1;
      }
      throw e;
    }
    const response = await runRequest(
      {
        name: raw.name,
        method: raw.method,
        url: interpolated.url,
        headers: interpolated.headers,
        body: interpolated.body,
      },
      runOpts,
    );
    responses.push(response);
  }

  io.stdout.write(format(responses, { mode: args.output, color: args.color }));

  if (args.failOnError) {
    for (const r of responses) {
      if (!r.ok) return 1;
    }
  }
  return 0;
}

function defaultReadFile(path: string): string {
  return readFileSync(path, 'utf8');
}

function missingFetch(): never {
  throw new Error(
    'global fetch is not available; upgrade to Node 20+ or inject io.fetch',
  );
}

// Entry point when invoked as a script.
const isDirect =
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith('/main.js') === true ||
  process.argv[1]?.endsWith('\\main.js') === true;
if (isDirect) {
  main({
    argv: process.argv.slice(2),
    env: process.env,
    stdout: process.stdout,
    stderr: process.stderr,
  }).then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(
        `fatal: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`,
      );
      process.exit(1);
    },
  );
}
