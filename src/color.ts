// Hand-rolled ANSI so the package has zero runtime deps. Each helper is a
// simple wrap; we short-circuit to the identity function when color is off so
// the formatter code is the same shape in both modes.

export type Colorizer = (s: string) => string;

export interface Palette {
  dim: Colorizer;
  bold: Colorizer;
  green: Colorizer;
  yellow: Colorizer;
  red: Colorizer;
  cyan: Colorizer;
  magenta: Colorizer;
}

const CODES = {
  dim: [2, 22],
  bold: [1, 22],
  green: [32, 39],
  yellow: [33, 39],
  red: [31, 39],
  cyan: [36, 39],
  magenta: [35, 39],
} as const;

function wrap(open: number, close: number): Colorizer {
  return (s: string) => `\x1b[${open}m${s}\x1b[${close}m`;
}

const COLORED: Palette = {
  dim: wrap(CODES.dim[0], CODES.dim[1]),
  bold: wrap(CODES.bold[0], CODES.bold[1]),
  green: wrap(CODES.green[0], CODES.green[1]),
  yellow: wrap(CODES.yellow[0], CODES.yellow[1]),
  red: wrap(CODES.red[0], CODES.red[1]),
  cyan: wrap(CODES.cyan[0], CODES.cyan[1]),
  magenta: wrap(CODES.magenta[0], CODES.magenta[1]),
};

const identity: Colorizer = (s) => s;

const PLAIN: Palette = {
  dim: identity,
  bold: identity,
  green: identity,
  yellow: identity,
  red: identity,
  cyan: identity,
  magenta: identity,
};

export function palette(enabled: boolean): Palette {
  return enabled ? COLORED : PLAIN;
}

/** Color a status code by its class: 2xx green, 3xx cyan, 4xx yellow, 5xx red. */
export function colorStatus(p: Palette, status: number): string {
  const s = String(status);
  if (status >= 200 && status < 300) return p.green(s);
  if (status >= 300 && status < 400) return p.cyan(s);
  if (status >= 400 && status < 500) return p.yellow(s);
  if (status >= 500) return p.red(s);
  return p.dim(s);
}
