// Output formatting. Pure: take ResponseRecord[], return a string. Two modes:
// human (default) for terminals, and json for machine pipelines.

import { palette, colorStatus, type Palette } from './color.js';
import type { ResponseRecord } from './runner.js';

export type OutputMode = 'human' | 'json';

export interface FormatOptions {
  mode: OutputMode;
  color: boolean;
}

export function format(
  responses: ResponseRecord[],
  opts: FormatOptions,
): string {
  if (opts.mode === 'json') return formatJson(responses);
  return formatHuman(responses, palette(opts.color));
}

function formatJson(responses: ResponseRecord[]): string {
  const arr = responses.map((r) => ({
    name: r.name,
    method: r.method,
    url: r.url,
    ok: r.ok,
    status: r.status,
    statusText: r.statusText,
    durationMs: r.durationMs,
    headers: Object.fromEntries(r.headers),
    body: r.body,
    error: r.error,
  }));
  return JSON.stringify(arr, null, 2) + '\n';
}

function formatHuman(responses: ResponseRecord[], p: Palette): string {
  const out: string[] = [];
  for (let i = 0; i < responses.length; i += 1) {
    const r = responses[i] as ResponseRecord;
    if (i > 0) out.push('');
    out.push(formatOne(r, p));
  }
  return out.join('\n') + '\n';
}

function formatOne(r: ResponseRecord, p: Palette): string {
  const label = r.name ? p.magenta(`[${r.name}] `) : '';
  const head = `${label}${p.bold(r.method)} ${r.url}`;
  const lines: string[] = [head];

  if (r.error != null) {
    lines.push(`  ${p.red('ERROR')} ${r.error}  ${p.dim(`(${r.durationMs}ms)`)}`);
    return lines.join('\n');
  }

  const statusLine =
    `  ${colorStatus(p, r.status)} ${r.statusText}` +
    `  ${p.dim(`(${r.durationMs}ms)`)}`;
  lines.push(statusLine);

  for (const [k, v] of r.headers) {
    lines.push(`  ${p.dim(k)}: ${v}`);
  }

  if (r.body.length > 0) {
    lines.push('');
    // Pretty-print JSON bodies if we can; fall through to raw text otherwise.
    const pretty = tryPrettyJson(r.body);
    const bodyText = pretty ?? r.body;
    for (const line of bodyText.split('\n')) {
      lines.push(`  ${line}`);
    }
  }

  return lines.join('\n');
}

function tryPrettyJson(s: string): string | null {
  const t = s.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return null;
  try {
    return JSON.stringify(JSON.parse(t), null, 2);
  } catch {
    return null;
  }
}
