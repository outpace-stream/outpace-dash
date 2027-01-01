# Repository Guidelines

## Project Structure

`outpace-dash` is a web dashboard for [Outpace](https://github.com/outpace-stream/outpace-engine)
engines. The design lives in the engine repo: `docs/superpowers/specs/2026-12-05-outpace-dash-design.md`
(epic outpace-stream/outpace-engine#696).

- `web/`: the single-page app. React + TypeScript + Vite, Tailwind CSS, shadcn/ui components
  (`web/src/components/ui/`), TanStack Query. Biome lints and formats; Vitest runs tests.
- `server/`: the Rust (axum) server crate `outpace-dash`. It embeds `web/dist` in release builds,
  serves the app with an `index.html` fallback, `GET /healthz` and `GET /api/engines`. The config
  file (`config.rs`, watched by `config/store.rs`) is the only source of engines; `engines.rs`
  probes them. `proxy.rs` (and `proxy/`) forwards `/e/{engine}/{route}` to engines; `guard.rs`
  holds the `Host` DNS-rebinding guard and the same-origin check; `upstream.rs` is the shared
  HTTP/HTTPS client (rustls with `ring`). `events.rs` (and `events/`) is the merged event feed
  `/api/events`: one upstream `/events` subscription per engine, fanned out to browsers.
- `Dockerfile`: multi-stage build to a static, non-root, scratch-based image.
- `compose.yaml`: example deployment next to an engine; `dash.example.toml`: example config file.
- `.github/workflows/`: CI (`ci.yml`), identifier hygiene (`hygiene.yml`), image publishing
  (`container.yml`).

## Build, Test, and Development Commands

Frontend (run in `web/`, pnpm version from `packageManager`):

- `pnpm install --frozen-lockfile`
- `pnpm lint` (Biome lint + format check), `pnpm format` to fix
- `pnpm typecheck`, `pnpm test`, `pnpm build` (writes `web/dist`)
- `pnpm dev`: Vite dev server; proxies `/healthz`, `/api` and `/e` to a server on `127.0.0.1:8080`.
  `OUTPACE_DASH_MOCK=1 pnpm dev` serves synthetic engines from `web/src/mock/` instead.
- `pnpm build && pnpm e2e`: Playwright layout smoke tests (360px and 1280px) against `vite
  preview` with the mock; install the browser once with
  `pnpm exec playwright install chromium-headless-shell`

Server (repo root, toolchain pinned in `rust-toolchain.toml`):

- `cargo fmt --all --check`
- `cargo clippy --workspace --all-targets --locked -- -D warnings`
- `cargo test --workspace --locked`
- `cargo run -p outpace-dash -- serve --listen 127.0.0.1:8080`

The server builds without `web/dist` (it answers app routes with 503 until a build exists). Run
`pnpm build` first to serve the real app. Debug builds read `web/dist` from disk on each request;
release builds embed it.

Image: `docker build -t outpace-dash:local .`

Run every gate above before opening a pull request; CI runs the same commands.

## Coding Style

- Rust: edition 2024, `rustfmt`, Clippy clean with warnings denied. `snake_case` functions and
  modules, `PascalCase` types, `SCREAMING_SNAKE_CASE` constants and env vars. Environment
  variables use the `OUTPACE_DASH_` prefix.
- TypeScript: strict mode, Biome formatting. Components in `PascalCase`, hooks `useX`. Add shadcn
  components under `web/src/components/ui/` and keep them close to upstream.
- Output: user-facing server output (startup banner, CLI errors) goes to stderr with
  `eprintln!`. Do not add a logging framework without weighing its cost.

## Performance & Efficiency

Performance and resource efficiency are core goals, as in the engine.

- Every buffer, cache, queue and channel is bounded and sized deliberately.
- The server streams proxied media and event feeds; it never buffers whole bodies.
- No busy polling, no per-request tasks that outlive the request, no per-chunk allocations on
  proxy paths.
- Do not add a dependency, feature flag or background loop without weighing its CPU, memory and
  size cost. This includes frontend bundle size.
- A regression in startup, memory, CPU, latency or bundle size needs a measurement and explicit
  maintainer sign-off in the PR.

## UI Rules

- Phone-first. No horizontal page scroll at any width (check 360px wide; `pnpm e2e` asserts
  it). Wide tables become cards or stacked rows on a phone.
- Headed sections are panels: every `Section`, and the headline `StatStrip`, is one bordered panel
  (`web/src/components/layout/`). The `PageHeader`, search and filter bars, forms and side lists
  sit directly on the page. Inside a panel, hairlines and spacing separate rows; nothing gets a box
  of its own except controls, warnings, errors and video, and a panel never holds a panel. Rows
  get a fill only while hovered or selected. `pnpm e2e` asserts it on the
  routes in `surfaceRoutes` (`web/e2e/layout.spec.ts`); add a route there when it is converted.
- Reuse the shared parts before writing a new one: `Pill`, `SortHeader` and `CopyButton` /
  `CopyIconButton` in `web/src/components/`, and `Section`, `MessageSection` (a panel that only
  says something) and `Notice` (a warning or error inside a page) in `web/src/components/layout/`.
- At most one primary (orange) button in a page header or form. In rows, the main action is
  outlined and last, the others are `ghost`.
- Client routes never reuse the server's prefixes (`/api`, `/e`, `/events`, `/healthz`) and
  never end in a dotted segment (the server answers those with 404). The selected engine is the
  `?engine=<id>` search param (absent means the saved choice, else the first reachable engine;
  there is no All-engines view).
- Dark theme by default (light and system are options), palette: background `#0b0d12`, panel and sidebar
  `#12151c`, panel2 `#171b24`, line `#232836`, text `#e6e8ee`, muted `#8a91a3`, accent
  `#fd582c` (Outpace brand orange; `#ad3a11` in the light theme), ok `#2ecc8f`, warn `#facc15`,
  bad `#ff5c8a` (tokens in `web/src/index.css`). Keep every accent and state pairing at WCAG AA
  and check it with `python3 web/scripts/check-contrast.py` when changing a token.
- Branding: the logo is vendored in `web/brand/` from `outpace-stream/assets`; regenerate the
  mark, favicons and app icons with `python3 web/scripts/build-brand-assets.py` (needs
  `rsvg-convert`) after refreshing it.

## Testing Guidelines

- Rust: unit tests beside modules; `#[tokio::test]` for async. Router tests use in-memory assets
  (`MemoryAssets`) and do not depend on a frontend build.
- Frontend: Vitest + Testing Library, files named `*.test.ts(x)` beside the code.
- Tests never contact real engines or the internet. Live tests, when added, are opt-in through
  environment variables and skipped by default.

## Documentation

`README.md` is the user documentation and must always match the behavior on `main`. Any change a
user or operator can observe (CLI flags, `OUTPACE_DASH_*` variables, config keys, defaults, routes,
image tags, compose example) updates the README in the same PR. The PR description states what
documentation changed, or why none needed to.

Never use em dashes in docs, README, PR, issue or commit text; use colons, commas or parentheses.

## Commit & Pull Request Guidelines

- Keep `main` releasable. Work on topic branches with exactly one of these prefixes: `feat/`,
  `fix/`, `docs/`, `test/`, `chore/`. Never use `agent/`, `worktree-`, `t3/` or other
  automation-specific prefixes. Create branches from `main` and verify with
  `git merge-base --is-ancestor main <branch>`.
- Conventional commit subjects, for example `feat(server): proxy engine routes`.
- PR descriptions: behavior, commands run, Docker/release/env-var impact, performance impact,
  documentation changes, `Closes #N`.
- Release tags are `vX.Y.Z`; update the versions in `server/Cargo.toml` and `web/package.json`
  before tagging. Pushes to `main` publish `ghcr.io/outpace-stream/outpace-dash:edge`; tags publish
  versioned images and `latest`.

## Security

- No authentication yet: anyone who can reach the dashboard can control every configured engine.
  Keep defaults safe: the binary listens on `127.0.0.1:8080` unless told otherwise, and the
  compose example publishes on loopback.
- The server must never become an open proxy: only engines from its config file, only native
  engine route prefixes, never follow redirects to other hosts.
- Do not commit secrets, private captures or local sandbox state.

### AceStream Identifier Hygiene

Content ids, infohashes and stream names must **never** appear in tracked files: source, tests,
fixtures, demo data, screenshots, docs, commit messages, issues or PRs. Where a 40-hex string is
syntactically required, use the synthetic placeholder `0123456789abcdef0123456789abcdef01234567`.
Real ids, when needed for live checks, live only in a gitignored `acestream-ids.txt` at the repo
root and are referred to by registry identifier (`cid1`); no code reads that file.

This is enforced by `outpace-stream/actions/identifier-hygiene@v1` in CI (`hygiene.yml`).
Legitimate non-identifier 40-hex values go in `tools/hygiene/allowed-identifiers.txt` with a
justification (a missing file means an empty allowlist). Activate the local hook once per clone
with `git config core.hooksPath .githooks`; run `.githooks/pre-commit --all` to scan every tracked
file.
