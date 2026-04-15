# http-runner

A zero-dependency CLI that **parses and executes `.http` files** — the same format VS Code's REST Client extension uses. Run the requests you already keep next to your source from the terminal or CI. Node 20 + TypeScript strict, no runtime deps, ships as a multi-stage alpine container.

![screenshot](assets/screenshot.png)

Developers already edit `.http` files in their IDEs for manual API testing. `http-runner` takes those same files and runs them from the command line.

- **hurl** is excellent but Rust-only and has its own syntax.
- **httpie** is interactive.
- **Postman** needs a GUI.
- `.http` is plain text, git-friendly, and already in your repo.

## Install

```sh
docker pull ghcr.io/sen-ltd/http-runner:latest   # or build locally
# or
git clone https://github.com/sen-ltd/http-runner.git
cd http-runner && npm install && npm run build
```

## Quick tour

Given this `api.http`:

```http
@host = https://httpbin.org

### Get IP
# @name getIp
GET {{host}}/ip
Accept: application/json

### Echo JSON
POST {{host}}/anything
Content-Type: application/json

{"hello": "world"}
```

Run them all:

```sh
http-runner api.http
```

Run just one:

```sh
http-runner --name getIp api.http
```

Override a variable:

```sh
http-runner --vars host=https://staging.example.com api.http
```

Use in CI (fail the build on any non-2xx):

```sh
http-runner --fail-on-error --output json smoke-tests.http
```

Pick up secrets from the environment:

```http
GET {{host}}/me
Authorization: Bearer {{$env.API_TOKEN}}
```

## `.http` format (the subset we support)

```
@variable = value                  ← file-scoped variables

### separator line                  ← marks a new request block
# @name optionalName                ← name for --name filtering
METHOD URL                          ← first non-comment line of the block
Header: Value                       ← zero or more header lines
                                    ← blank line
body goes here until the next ###
```

- Variables are referenced as `{{host}}`.
- Environment variables are referenced as `{{$env.API_TOKEN}}`.
- Both `#` and `//` start comments.
- Comments can appear before the request line or between requests; they're skipped.
- The body is everything from the first blank line after the headers up to the next `###` separator or EOF, including blank lines inside the body.

We deliberately do **not** implement: response assertions, random/UUID/date generators, chained requests that reference previous responses, or multipart/file upload helpers. They're useful, but they drift away from "run the file".

## CLI reference

```
http-runner [options] <file.http>

--name NAME             only run the request named "# @name NAME"
--vars KEY=VAL,K=V      override variables (comma-separated)
--timeout MS            per-request timeout in ms (default 10000)
--output human|json     output format (default human)
--no-color              disable ANSI color
--fail-on-error         exit 1 on any non-2xx response
-h, --help              show help
-V, --version           show version

Exit codes: 0 success  1 request/parse/interpolation error  2 bad args
```

## Docker

```sh
docker build -t http-runner .

# Run a file from the host (mount into /work)
docker run --rm -v "$PWD":/work http-runner /work/api.http
```

The image is a multi-stage build: Node 20 alpine for TypeScript compile, then a minimal alpine runtime stage with the compiled `dist/` and a non-root user. Size: ~136 MB.

## Design notes

`http-runner` splits into four small pure modules plus an IO shell:

- `parser.ts` — string → `RawRequest[]`. No IO, no fetch.
- `interpolator.ts` — `{{var}}` substitution. No IO.
- `runner.ts` — takes a `fetch` function as a parameter. That single design choice made tests fast and reliable: no `nock`, no `msw`, no real network.
- `formatter.ts` — `ResponseRecord[]` → string, human or JSON.
- `main.ts` — argv → file read → parse → interpolate → run → format → exit code.

Node 20 shipped a global `fetch`, so the runtime HTTP client costs zero bytes of `node_modules`. The built image doesn't even have a `node_modules/` directory — it's just compiled JS + `package.json` + `LICENSE`.

## Tradeoffs

- **No response assertions.** `hurl` has these and they're great for writing smoke tests. For `http-runner`, use `--fail-on-error` and your exit-code check, or pipe `--output json` into `jq`.
- **No GraphQL helper.** GraphQL works fine as a normal `POST` with a JSON body; there's nothing specific in this tool for it.
- **No multipart / file upload syntax.** The `.http` format has rough conventions for this; we don't parse them.
- **No auth flow helpers.** `{{$env.X}}` is the escape hatch: script your token fetch outside, export it, and reference it.

## License

MIT

<!-- sen-publish:links -->
## Links

- 📝 dev.to: https://dev.to/sendotltd/i-built-a-cli-runner-for-vs-codes-http-files-in-500-lines-of-typescript-4oc0
<!-- /sen-publish:links -->
