// Parser for the .http file format popularized by VS Code's REST Client
// extension. Pure function: takes a string, returns Request[]. No IO.
//
// Grammar (simplified, faithful to the common subset):
//
//   file         := (variable | request)*
//   variable     := "@" name "=" value NEWLINE
//   request      := separator? comment* name? request-line header* blank body?
//   separator    := "###" rest-of-line NEWLINE
//   name         := "# @name" ident NEWLINE
//   comment      := ("#" | "//") rest-of-line NEWLINE
//   request-line := METHOD SP URL (SP VERSION)? NEWLINE
//   header       := HEADER-NAME ":" HEADER-VALUE NEWLINE
//   blank        := NEWLINE
//   body         := any-text-until-next-separator-or-eof
//
// Notes:
// - Headers end at the first blank line. Everything after that (up to the next
//   ### separator or EOF) is body, including blank lines within the body.
// - A line that is only whitespace counts as blank.
// - `@var = value` at the top of the file defines a file-scoped variable.
//   Variables can also appear between requests; we collect them all up front
//   in a single pass so order-of-definition doesn't matter for interpolation.
// - We do NOT interpolate here. The parser returns the raw text and leaves
//   {{var}} substitution to interpolator.ts so the two concerns can be tested
//   in isolation.

export interface RawRequest {
  /** Optional name declared via `# @name foo` */
  name: string | null;
  method: string;
  url: string;
  /** Raw HTTP version if the user wrote one (e.g. "HTTP/1.1"); usually absent */
  version: string | null;
  headers: Array<[string, string]>;
  body: string | null;
  /** 1-based line number of the request line, for error messages */
  line: number;
}

export interface ParsedFile {
  variables: Record<string, string>;
  requests: RawRequest[];
}

export class ParseError extends Error {
  constructor(
    message: string,
    public readonly line: number,
  ) {
    super(`line ${line}: ${message}`);
    this.name = 'ParseError';
  }
}

const METHODS = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'TRACE',
  'CONNECT',
]);

const VAR_RE = /^@([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*(.*)$/;
const NAME_RE = /^#\s*@name\s+([A-Za-z0-9_\-.]+)\s*$/;
const REQUEST_LINE_RE = /^([A-Z]+)\s+(\S+)(?:\s+(HTTP\/[0-9.]+))?\s*$/;

function isBlank(line: string): boolean {
  return line.trim() === '';
}

function isComment(line: string): boolean {
  const t = line.trimStart();
  return t.startsWith('#') || t.startsWith('//');
}

function isSeparator(line: string): boolean {
  return line.trimStart().startsWith('###');
}

export function parse(source: string): ParsedFile {
  // Normalize line endings. The trailing \n (if any) gets stripped by split so
  // we also filter an empty trailing sentinel.
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  // Drop a single trailing empty string that comes from a final newline so we
  // don't accidentally see a "phantom blank line" after the body.
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  const variables: Record<string, string> = {};
  const requests: RawRequest[] = [];

  let i = 0;
  const n = lines.length;

  // Pass 1: walk line by line. Variables and requests can interleave but every
  // separator starts a new request block.
  while (i < n) {
    const line = lines[i] as string;

    // Skip standalone blank or separator lines between blocks.
    if (isBlank(line) || isSeparator(line)) {
      i += 1;
      continue;
    }

    // Top-level variable.
    const varMatch = VAR_RE.exec(line);
    if (varMatch) {
      const [, key, value] = varMatch as unknown as [string, string, string];
      variables[key] = value.trim();
      i += 1;
      continue;
    }

    // Comment-only line (not a request-name marker). Just skip.
    if (isComment(line) && !NAME_RE.test(line)) {
      i += 1;
      continue;
    }

    // Otherwise we must be at the start of a request block. Collect any
    // leading comments / name marker, then the request line.
    let name: string | null = null;
    while (i < n) {
      const cur = lines[i] as string;
      if (isBlank(cur)) {
        i += 1;
        continue;
      }
      if (isSeparator(cur)) {
        i += 1;
        continue;
      }
      const nameMatch = NAME_RE.exec(cur);
      if (nameMatch) {
        name = nameMatch[1] as string;
        i += 1;
        continue;
      }
      if (isComment(cur)) {
        i += 1;
        continue;
      }
      // First non-skippable line is the request line.
      break;
    }

    if (i >= n) break;

    const reqLineIdx = i;
    const reqLine = lines[i] as string;
    const m = REQUEST_LINE_RE.exec(reqLine.trim());
    if (!m) {
      throw new ParseError(
        `expected request line (e.g. "GET https://example.com"), got: ${reqLine}`,
        reqLineIdx + 1,
      );
    }
    const method = (m[1] as string).toUpperCase();
    if (!METHODS.has(method)) {
      throw new ParseError(`unknown HTTP method "${method}"`, reqLineIdx + 1);
    }
    const url = m[2] as string;
    const version = (m[3] ?? null) as string | null;
    i += 1;

    // Headers: until blank line or separator or EOF.
    const headers: Array<[string, string]> = [];
    while (i < n) {
      const cur = lines[i] as string;
      if (isBlank(cur)) break;
      if (isSeparator(cur)) break;
      // Comments inside the header block are allowed; skip them.
      if (isComment(cur)) {
        i += 1;
        continue;
      }
      const colon = cur.indexOf(':');
      if (colon < 0) {
        throw new ParseError(
          `expected "Header: Value" line, got: ${cur}`,
          i + 1,
        );
      }
      const hname = cur.slice(0, colon).trim();
      const hval = cur.slice(colon + 1).trim();
      if (hname === '') {
        throw new ParseError(`empty header name`, i + 1);
      }
      headers.push([hname, hval]);
      i += 1;
    }

    // Consume the single blank line that terminates the header block, if any.
    if (i < n && isBlank(lines[i] as string)) i += 1;

    // Body: everything until the next separator or EOF.
    const bodyLines: string[] = [];
    while (i < n) {
      const cur = lines[i] as string;
      if (isSeparator(cur)) break;
      bodyLines.push(cur);
      i += 1;
    }

    // Trim trailing blank lines from the body so "GET\n\n\n###" produces a
    // request with body === null instead of body === "\n\n".
    while (bodyLines.length > 0 && isBlank(bodyLines[bodyLines.length - 1] as string)) {
      bodyLines.pop();
    }

    const body = bodyLines.length === 0 ? null : bodyLines.join('\n');

    requests.push({
      name,
      method,
      url,
      version,
      headers,
      body,
      line: reqLineIdx + 1,
    });
  }

  return { variables, requests };
}
