# outpace-dash

A phone-first web dashboard for [Outpace](https://github.com/outpace-stream/outpace-engine)
engines.

**Status: early.** This release serves the app shell (navigation, engine switcher, theme), a
health route and the configured engine list with reachability. The engine proxy, the stream
monitor and playback arrive in upcoming releases (tracked in outpace-stream/outpace-engine#696).

## Run with Docker Compose

[`compose.yaml`](compose.yaml) runs the dashboard next to an Outpace engine on a private network.
The engine publishes no API port; only its peer port (TCP 8621) is published so swarms can reach
it.

```sh
docker compose up -d
```

Open <http://127.0.0.1:8080>. The dashboard is published on loopback by default; set
`OUTPACE_DASH_HOST=0.0.0.0` (and optionally `OUTPACE_DASH_PORT`) to open it to your network.

The example defines its one engine with `OUTPACE_DASH_ENGINE=http://outpace:6878`. The engine's
DNS-rebinding guard accepts the single-label name `outpace` by default; the example also lists
it in `OUTPACE_ALLOWED_HOSTS` so it keeps working under `OUTPACE_HOST_CHECK=strict`. An engine
that refuses the dashboard's `Host` shows as answering HTTP 403. For several engines, use a
config file (below) and uncomment the `./config:/config:ro` volume.

## Run the image alone

```sh
docker run -d --name outpace-dash -p 127.0.0.1:8080:8080 ghcr.io/outpace-stream/outpace-dash:edge
```

Image tags:

| Tag | Source |
| --- | --- |
| `edge` | latest commit on `main` |
| `X.Y.Z`, `X.Y`, `latest` | release tags `vX.Y.Z` |
| `sha-<commit>` | a specific commit |

While the repository is private, the package is private too: run
`docker login ghcr.io` with a token that has `read:packages` before pulling, or make the package
public.

Images are built for `linux/amd64` and `linux/arm64`. The image is built from scratch, contains
only the static `outpace-dash` binary (the web app is embedded in it), and runs as uid 10001. Its
`HEALTHCHECK` runs `outpace-dash healthcheck`.

## Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `--listen <ADDR>` | | Listen address; overrides `OUTPACE_DASH_LISTEN` and the file's `listen` |
| `OUTPACE_DASH_LISTEN` | `127.0.0.1:8080` | Listen address; overrides the file's `listen`. The container image sets `0.0.0.0:8080`; in a container, change the port here rather than with `--listen` so the image healthcheck probes the same address |
| `--config <PATH>` | | Config file; overrides `OUTPACE_DASH_CONFIG` |
| `OUTPACE_DASH_CONFIG` | `/config/dash.toml` | Config file. A missing file at the default path is fine; a path set with `--config` or this variable must exist at startup |
| `OUTPACE_DASH_ENGINE` | | Single-engine shortcut: the URL of one engine, listed with id `default` and named after its host. Used only when the config file does not exist |

Listen address precedence: `--listen`, then `OUTPACE_DASH_LISTEN`, then the file's `listen`, then
`127.0.0.1:8080`. The image sets `OUTPACE_DASH_LISTEN`, so inside a container the file's `listen`
applies only if you clear that variable.

### Config file

Engines are defined only by the operator: in the config file, or with `OUTPACE_DASH_ENGINE` when
there is no file. Nothing in the UI or API can add an engine or change where the dashboard
connects. [`dash.example.toml`](dash.example.toml) is a commented example:

```toml
listen = "127.0.0.1:8080"                # optional, see precedence above

[[engine]]
id = "home"                              # a-z, 0-9 and '-', unique; used in dashboard paths
name = "Home server"                     # optional, defaults to the id
url = "http://outpace:6878"              # what the dashboard connects to; Docker names are fine
public_url = "http://192.168.1.10:6878"  # optional, for Copy URL and Open in VLC
# token = "..."                          # optional, reserved for engine auth, unused for now
```

- `url` and `public_url` must be `http://` or `https://` URLs with a host and no
  `user:password@`, query or fragment. A path prefix is allowed. Probing `https` engines is not
  supported yet (they show as unreachable with that reason).
- `token` is never returned by the API or written to the logs.
- Unknown keys are errors, so typos do not go unnoticed. At most 64 engines.
- When both the file and `OUTPACE_DASH_ENGINE` exist, the file wins and the variable is ignored
  (logged at startup). An invalid `OUTPACE_DASH_ENGINE` stops startup only when there is no
  file to use instead.
- Ports must be 1 to 65535; `host:` with an empty port is rejected.

**Hot reload.** The dashboard reads the file every 2 seconds and applies a change once it has
been stable for two reads, so an edit takes effect within about 4 seconds, without a restart.
If the new file is invalid (or is removed), the dashboard keeps the last good configuration and
reports the error in `GET /api/engines` and on stderr; fixing the file clears it. A file created
after startup is picked up too. Removing a file at the default path (not one set with
`--config` or `OUTPACE_DASH_CONFIG`) falls back to `OUTPACE_DASH_ENGINE`, or to no engines. A changed `listen` is logged and takes effect on restart; reload
never restarts the listener (when `--listen` or `OUTPACE_DASH_LISTEN` is set, the log says the
file's value is ignored instead). If the file is invalid at startup, the dashboard starts with the
`OUTPACE_DASH_ENGINE` engine (or none) and reports the error.

In Docker, mount the config **directory**, for example `./config:/config:ro`, not the file
itself. Editors save by writing a new file and renaming it over the old one; a single-file bind
mount keeps pointing at the old file, so the change would never reach the container. The image
runs as uid 10001, so the file must be readable by that user (for example mode `644`).

Commands:

- `outpace-dash serve` (the default): serve the dashboard.
- `outpace-dash healthcheck`: exit 0 when the server at the listen address answers
  `GET /healthz` with 200 (a wildcard address is probed on loopback).
- `outpace-dash --help`, `outpace-dash --version`.

## HTTP routes

| Route | Response |
| --- | --- |
| `GET /healthz` | `{"status":"ok","version":"<version>"}` |
| `GET /api/engines` | the configured engines and config state, see below |
| `GET /assets/*` | built, content-hashed app files, cached as immutable; 404 when missing |
| other `GET`/`HEAD` paths | a static file when one exists, else the app's `index.html` (client-side routes); paths that look like files return 404 when missing |

Other methods return 405. Unknown `/api/*` paths return 404.

`GET /api/engines` lists the engines read-only, in config order. It never includes an engine's
`url` or `token`:

```json
{
  "engines": [
    {
      "id": "home",
      "name": "Home server",
      "public_url": "http://192.168.1.10:6878",
      "reachable": true,
      "version": "1.6.0",
      "error": null,
      "http_status": 200,
      "latency_ms": 2,
      "checked_at_ms": 1796400001000
    }
  ],
  "config_error": null,
  "config": {
    "source": "file",
    "path": "/config/dash.toml",
    "generation": 3,
    "loaded_at_ms": 1796400000000,
    "error_at_ms": null
  }
}
```

- `config_error` is the reason the config file could not be used (null when it is fine); the
  engines are then the last good configuration. `config.source` is `file`, `env` (the
  `OUTPACE_DASH_ENGINE` shortcut) or `none`; `generation` increases on every reload.
- `reachable` is true when the engine's `GET /healthz` answered 2xx. `version` comes from the
  engine's `GET /engine` (`null` on engines without that route). `error` says why an engine is
  unreachable (for example `timed out`, `https not supported yet`, or an HTTP 403 hint about
  the engine's `OUTPACE_ALLOWED_HOSTS`), or `not checked yet` before its first probe.
- Probes run only when this route is requested, never in the background. Results are reused for
  5 seconds; after that, requests keep answering from the cache while one refresh probes the
  stale engines (at most 8 at a time, 2 seconds each, 6 seconds in all), so a hung engine never
  stalls the page. Only an engine with no result yet (first request, or after a reload) makes a
  request wait, for at most the refresh deadline.

## Using the dashboard

- **Sections:** Streams, Play / Search, Broadcasts, Support sources, Cast devices, Origin HLS,
  Network & peers, Engine, and Settings · Engines. On a phone, Streams, Play and Broadcast are in
  the bottom tab bar and the rest are under More. Most sections are placeholders in this release.
- **Engine scope:** the switcher at the top of the sidebar (top bar on a phone) shows "All
  engines" (the default) or one engine, each with a reachability dot and version. The scope is
  part of the URL (`/streams?engine=home`, using the engine id), so links keep it, and your last
  choice is remembered in this browser.
- **Theme:** dark by default; light or "follow the system" can be picked from the sidebar footer
  or the More sheet, and is remembered in this browser.

## Security

There is no authentication yet. Anyone who can reach the dashboard can see the configured
engines, and will be able to control every one of them once the engine proxy lands. They cannot
add engines or change where the dashboard connects. Keep it on loopback or a trusted network.

## Development

Requirements: Node 24 or newer with pnpm (version in `web/package.json`), Rust via `rustup`
(toolchain pinned in `rust-toolchain.toml`), Docker for the image.

```sh
# web app
cd web
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck && pnpm test && pnpm build

# server (repo root); embeds web/dist when it exists
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo run -p outpace-dash -- --listen 127.0.0.1:8080

# image
docker build -t outpace-dash:local .
```

For frontend work, run the server and `pnpm dev` side by side; the Vite dev server proxies
`/healthz` and `/api` to `127.0.0.1:8080`. Without a server, `OUTPACE_DASH_MOCK=1 pnpm dev` (or
`pnpm preview`) answers `/api/engines` and `/healthz` with synthetic engines instead. To run
the server against a real engine outside a container, use
`OUTPACE_DASH_ENGINE=http://127.0.0.1:6878` or `--config ./dash.toml`.

Layout smoke tests run in Playwright against the production build at 360px and 1280px wide
(no horizontal page scroll, phone 2x2 totals, More sheet):

```sh
cd web
pnpm exec playwright install chromium-headless-shell   # once
pnpm build && pnpm e2e
SCREENSHOTS=1 pnpm exec playwright test -g screenshots  # PNGs in web/test-results/screenshots
```

Contributor rules (branch names, identifier hygiene, performance) are in [AGENTS.md](AGENTS.md).

## License

[AGPL-3.0-or-later](LICENSE), the same license as Outpace.
