# outpace-dash

A phone-first web dashboard for [Outpace](https://github.com/outpace-stream/outpace-engine)
engines.

**Status: early.** This release serves the app shell (navigation, engine switcher, theme) and a
health route. Engine configuration, the engine proxy, the stream monitor and playback arrive in
upcoming releases (tracked in outpace-stream/outpace-engine#696).

## Run with Docker Compose

[`compose.yaml`](compose.yaml) runs the dashboard next to an Outpace engine on a private network.
The engine publishes no API port; only its peer port (TCP 8621) is published so swarms can reach
it.

```sh
docker compose up -d
```

Open <http://127.0.0.1:8080>. The dashboard is published on loopback by default; set
`OUTPACE_DASH_HOST=0.0.0.0` (and optionally `OUTPACE_DASH_PORT`) to open it to your network.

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
| `--listen <ADDR>` | | Listen address; overrides `OUTPACE_DASH_LISTEN` |
| `OUTPACE_DASH_LISTEN` | `127.0.0.1:8080` | Listen address. The container image sets `0.0.0.0:8080`; in a container, change the port here rather than with `--listen` so the image healthcheck probes the same address |

Commands:

- `outpace-dash serve` (the default): serve the dashboard.
- `outpace-dash healthcheck`: exit 0 when the server at the listen address answers
  `GET /healthz` with 200 (a wildcard address is probed on loopback).
- `outpace-dash --help`, `outpace-dash --version`.

## HTTP routes

| Route | Response |
| --- | --- |
| `GET /healthz` | `{"status":"ok","version":"<version>"}` |
| `GET /assets/*` | built, content-hashed app files, cached as immutable; 404 when missing |
| other `GET`/`HEAD` paths | a static file when one exists, else the app's `index.html` (client-side routes); paths that look like files return 404 when missing |

Other methods return 405.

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

There is no authentication yet. Anyone who can reach the dashboard will be able to control every
engine it is configured for once engine support lands. Keep it on loopback or a trusted network.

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
`pnpm preview`) answers `/api/engines` and `/healthz` with synthetic engines instead.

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
