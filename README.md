<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="web/brand/outpace-icon-dark.svg">
    <img alt="Outpace logo" src="web/brand/outpace-logo.svg" width="120">
  </picture>
</p>

<h1 align="center">Outpace Dashboard</h1>

<p align="center">
  <a href="https://github.com/outpace-stream/outpace-dash/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/outpace-stream/outpace-dash?sort=semver"></a>
  <a href="https://github.com/outpace-stream/outpace-dash/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/outpace-stream/outpace-dash/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0-or-later" src="https://img.shields.io/badge/license-AGPL--3.0--or--later-blue"></a>
</p>

<p align="center">
  <b>Watch, monitor and manage your <a href="https://github.com/outpace-stream/outpace-engine">Outpace</a> engines from a browser.</b><br>
  A phone-first web dashboard, shipped as one small container (<code>outpace-dash</code>).
</p>

<p align="center">
  <a href="#run-with-docker-compose">Run it</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#using-the-dashboard">Using it</a> ·
  <a href="#security">Security</a> ·
  <a href="https://github.com/outpace-stream/outpace-engine/wiki">Engine docs</a> ·
  <a href="https://github.com/outpace-stream/outpace-dash/issues">Report a problem</a>
</p>

<p align="center">
  <img alt="Overview page with traffic totals, a table of played streams and broadcasts, and the details of the selected stream" src="docs/assets/screenshot-overview.png" width="640">
  &nbsp;&nbsp;
  <img alt="The same page on a phone, with streams as rows and a bottom tab bar" src="docs/assets/screenshot-overview-phone.png" width="185">
</p>

<p align="center"><sub>Demo data, not real streams.</sub></p>

> [!WARNING]
> **The dashboard has no authentication yet.** Anyone who can open it can control every engine it
> is configured for. Keep it on loopback or a network you trust, and read [Security](#security)
> before you publish it anywhere else.

## What it does

- **Shows what your engine is doing.** Traffic totals and one table of played streams and
  broadcasts, updated live. Each stream has its viewers, peers, charts, pieces and log.
- **Plays in the browser.** Paste a content id, `acestream://` link or `tvbus://` link, search by
  name, or pick from the history. Players can pop out and follow you around the dashboard, several
  at once.
  For codecs a browser can't play, it offers Copy URL, Open in VLC and Cast instead.
- **Browses your channel lists** and exports them as one M3U playlist, with the address each player
  needs in its links.
- **Casts to TVs** on the engine's network, over DLNA/UPnP.
- **Manages the engine.** Stop streams, run broadcasts, support sources and managed HLS origins,
  and change engine settings.
- **Covers several engines.** Switch between a home server, a NAS and a TV box in one place.
- **Small and self-contained.** One static binary with the web app inside, no external services,
  and peer countries looked up in a local database.

## What you need

An Outpace engine that the dashboard can reach over HTTP. **Engine v1.6.0 or newer is
recommended**: earlier ones lack the event feed, stream logs, play history and settings, so the
dashboard falls back to polling and hides or disables what is missing. [TVBus](#tvbus) needs
engine v1.8.0 or newer. Lists, choosing search sources, the engine's network addresses in the address
menu, and the peers and pieces of TVBus streams need v1.9.0 or newer. Dashboard versions are
independent of engine versions.

This is an early release (0.x): settings and routes can still change between versions, so read the
[release notes](https://github.com/outpace-stream/outpace-dash/releases) before upgrading.

## Run with Docker Compose

[`compose.yaml`](compose.yaml) runs the dashboard next to an Outpace engine on a private network.
The engine publishes no API port; only its peer port (TCP 8621) is published so swarms can reach
it.

```sh
docker compose up -d
```

Open <http://127.0.0.1:8080>. By default the example follows the newest releases. To pin versions,
set `OUTPACE_DASH_IMAGE` and `OUTPACE_IMAGE`, for example in a `.env` file:

```dotenv
OUTPACE_DASH_IMAGE=ghcr.io/outpace-stream/outpace-dash:0.2.0
OUTPACE_IMAGE=ghcr.io/outpace-stream/outpace-engine:1.9.0
```

The dashboard is published on loopback by default; set
`OUTPACE_DASH_HOST=0.0.0.0` (and optionally `OUTPACE_DASH_PORT`) to open it to your network.

The example defines its one engine with `OUTPACE_DASH_ENGINE=http://outpace:6878`. The engine's
DNS-rebinding guard accepts the single-label name `outpace` by default; the example also lists
it in `OUTPACE_ALLOWED_HOSTS` so it keeps working under `OUTPACE_HOST_CHECK=strict`. An engine
that refuses the dashboard's `Host` shows as answering HTTP 403. For several engines, use a
config file (below) and uncomment the `./config:/config:ro` volume.

## Run the image alone

```sh
docker run -d --name outpace-dash -p 127.0.0.1:8080:8080 ghcr.io/outpace-stream/outpace-dash:0.2.0
```

Image tags:

| Tag | Source |
| --- | --- |
| `X.Y.Z` | a [release](https://github.com/outpace-stream/outpace-dash/releases); pin this one |
| `X.Y`, `latest` | the newest release of that series, and the newest release |
| `edge` | latest commit on `main` |
| `sha-<commit>` | a specific commit |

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
| `OUTPACE_DASH_PERSISTENCE` | `sqlite:$XDG_STATE_HOME/outpace-dash/outpace-dash.sqlite3`, else `sqlite:$HOME/.local/state/outpace-dash/outpace-dash.sqlite3` | Shared dashboard persistence. Set `sqlite:<path>` to choose a SQLite file or `off` to disable persistence. The image sets `sqlite:/data/outpace-dash.sqlite3` |
| `OUTPACE_DASH_GEOIP_DB` | | An IP-to-country database in MaxMind DB format (`.mmdb`), such as DB-IP's free IP to Country Lite, for the peer country flags; unset or `off` shows no flags. Read once at startup. The container image sets `/usr/share/outpace-dash/dbip-country-lite.mmdb`, see [Peer countries](#peer-countries) |
| `OUTPACE_DASH_ALLOWED_HOSTS` | | Extra `Host` names the dashboard answers, comma-separated: `dash.example.com`, `*.example.com` (subdomains only), or `*` to turn the DNS-rebinding guard off. No ports. See [Security](#security) |
| `OUTPACE_DASH_HOST_CHECK` | `default` | `strict` stops trusting single-label names and `.local`, `.internal`, `.home.arpa`, `.lan`, `.localdomain` names without an `OUTPACE_DASH_ALLOWED_HOSTS` entry |
| `OUTPACE_DASH_MAX_PROXY_CONNECTIONS` | `256` | Most proxied requests in flight at once (1 to 65536); a playing video or an open event feed holds one for as long as it runs |
| `OUTPACE_DASH_MAX_PROXY_CONNECTIONS_PER_CLIENT` | `32` | Most proxied requests in flight from one client address (an IPv4 address or an IPv6 /64), 1 to 65536. Behind a reverse proxy every browser shares the proxy's address, so raise it to the global cap there |
| `OUTPACE_DASH_MAX_EVENT_SUBSCRIBERS` | `64` | Most open `/api/events` feeds at once (1 to 4096), see [Event feed](#event-feed) |

Invalid values of the last five stop startup with an error.

Listen address precedence: `--listen`, then `OUTPACE_DASH_LISTEN`, then the file's `listen`, then
`127.0.0.1:8080`. The image sets `OUTPACE_DASH_LISTEN`, so inside a container the file's `listen`
applies only if you clear that variable.

### Persistence

The dashboard opens one persistence backend at startup. SQLite is the supported backend. It
keeps [play history](#play-history) and saved [link addresses](#link-addresses). SQLite creates the database and its parent directory
as needed. In a container, mount a volume or a directory at `/data` that's writable by uid 10001.

To reuse an existing SQLite database, set `OUTPACE_DASH_PERSISTENCE=sqlite:<existing-path>`.
For example, set `OUTPACE_DASH_PERSISTENCE=sqlite:/data/history.sqlite3` to reopen a database
from an earlier container image. For a native install, point to the existing file under the
state directory or to the path you configured previously. A newer dashboard can upgrade the
database the first time it opens it, and older versions then refuse to use it. Back the file up
before you update: to go back to an older version, restore that backup.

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
# addresses = [{ name = "Tailscale", url = "http://100.64.0.10:6878" }]  # optional, see Link addresses
# direct_video = false                   # optional, see Direct video below; needs public_url
# token = "..."                          # optional, reserved for engine auth, unused for now
```

- `url`, `public_url` and the `url` of each `addresses` entry must be `http://` or `https://` URLs with a host and no
  `user:password@`, query or fragment. A path prefix is allowed if it has no empty, `.`, `..`
  or encoded-dot segments. `https` engines must present a certificate valid for their host name from a public CA (the Mozilla root list is built into
  the binary; the image has no CA bundle). Self-signed certificates are refused.
- `token` is never returned by the API or written to the logs, and the proxy does not send it
  yet: it is reserved for when engines support authentication.
- `addresses` (at most 16, each with a `name` and a `url`) adds entries to the address setting. See
  [Link addresses](#link-addresses).
- `direct_video` (default `false`) makes the browser load this engine's video from `public_url`
  instead of through the dashboard; it is an error without `public_url`. See
  [Direct video](#direct-video).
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
| `GET /api/events` | the merged live event feed of every engine (Server-Sent Events), see [Event feed](#event-feed) |
| `GET /api/history` | the streams every engine played, see [Play history](#play-history) |
| `DELETE /api/history?engine=<id>[&network=<n>&id=<stream>]` | removes one history entry, or clears one engine's history, see [Play history](#play-history) |
| `GET`, `POST`, `DELETE /api/addresses` | the named addresses saved in the dashboard, see [Link addresses](#link-addresses) |
| `GET /api/geoip?ip=<a>,<b>,...` | peer address countries, see [Peer countries](#peer-countries) |
| `/e/{engine}/{route}` | the engine proxy, see [Engine proxy](#engine-proxy) |
| `GET /assets/*` | built, content-hashed app files, cached as immutable; 404 when missing |
| other `GET`/`HEAD` paths | a static file when one exists, else the app's `index.html` (client-side routes); paths that look like files return 404 when missing |

Other methods return 405. Unknown `/api/*` paths return 404. Every route answers 403 to a
`Host` the DNS-rebinding guard refuses (see [Security](#security)).

`GET /api/engines` lists the engines read-only, in config order. It never includes an engine's
`url` or `token`:

```json
{
  "engines": [
    {
      "id": "home",
      "name": "Home server",
      "public_url": "http://192.168.1.10:6878",
      "addresses": [{ "name": "Tailscale", "url": "http://100.64.0.10:6878" }],
      "direct_video": false,
      "reachable": true,
      "version": "1.6.0",
      "error": null,
      "http_status": 200,
      "latency_ms": 2,
      "checked_at_ms": 1796400001000,
      "dashboard_address": "172.18.0.3"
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
  unreachable (for example `timed out`, a TLS certificate error, or an HTTP 403 hint about
  the engine's `OUTPACE_ALLOWED_HOSTS`), or `not checked yet` before its first probe.
- `dashboard_address` is this server's own address towards the engine, which the engine lists
  as the address of viewers playing through the dashboard (the Overview marks them "this
  dashboard"). It is the local end of a UDP socket connected to the engine (no packet is sent),
  worked out on the first successful probe and kept until the config reloads; `null` while the
  engine is unreachable. NAT, Docker port publishing or a reverse proxy between the dashboard
  and the engine can make the engine see a different address.
- Probes run only when this route is requested, never in the background. Results are reused for
  5 seconds; after that, requests keep answering from the cache while one refresh probes the
  stale engines (at most 8 at a time, 2 seconds each, 6 seconds in all), so a hung engine never
  stalls the page. Only an engine with no result yet (first request, or after a reload) makes a
  request wait, for at most the refresh deadline.

## Play history

The dashboard server records every stream each configured engine plays, whoever plays it (the
dashboard, VLC, a TV or any other client), and serves it on `GET /api/history` for the Play page.

- **Recording.** The server keeps one `GET /events` subscription open per configured engine for as
  long as it runs, separate from the browser feed, and follows config reloads (an added engine is
  followed, a removed one dropped, a changed URL or token reconnects). A `stream_started` event
  counts as a play. The first snapshot after each connection inserts streams already running that
  have no row yet (they started while the dashboard was down) without changing when they were last
  played, and later snapshots fill in the descriptor title once the engine knows it. Engines
  without `/events` are not recorded; the server says so in its log and asks again every 5
  minutes. Reconnects back off from 1 second to 1 minute.
- **Names.** An engine has no title for some streams: every TVBus channel, for example. When such
  a stream plays, and each time the server connects to the engine, entries without a name take the
  one in the engine's [channel lists](https://github.com/outpace-stream/outpace-engine/pull/925)
  (`GET /channels`), if lists are on and hold that stream. The name is saved with the entry, so it
  stays after the list is removed. A title from the engine always wins. Nothing is requested when
  every entry has a name.
- **Engine cost.** An engine does no snapshot work while nobody subscribes to its feed. With the
  recorder it builds one snapshot per second for as long as the dashboard runs, and the
  subscription takes one of its 32 feed connections.
- **Storage.** Play history uses the [configured persistence backend](#persistence). Playing a
  stream again updates its time and play count on that engine. The database keeps the 1000 most
  recently played entries. Writes run in batches off the feed path, and the queue holds up to
  256 changes before dropping new ones.
- **When persistence is unavailable**, the dashboard still runs, logs the reason, and returns
  `503` from the history API. This also applies when persistence is `off`.

`GET /api/history[?engine=<id>][&limit=<n>]` lists the most recently played streams first (all
engines unless `engine` names one; `limit` is 1 to 1000, default 200):

```json
{
  "entries": [
    {
      "engine": "home",
      "network": "ace",
      "id": "cid:0123456789abcdef0123456789abcdef01234567",
      "name": "Synthetic channel",
      "last_played": 1796400000000,
      "plays": 3
    }
  ]
}
```

`last_played` is Unix milliseconds; `name` is `null` until the engine knows the title. A
malformed query is `400 invalid_query`; history that is off or could not be opened is
`503 history_unavailable` with the reason in `message`.

`DELETE /api/history?engine=<id>&network=<network>&id=<stream>` removes one entry (the `id` is
percent-encoded, for example `cid%3A0123456789abcdef0123456789abcdef01234567`; a space is `%20`
and a `+` stays a plus; without `network` the id is removed on every network). `id` and `network`
are at most 512 bytes; the recorder skips streams whose id or network is longer or holds control
characters, so every recorded entry can be removed. `DELETE /api/history?engine=<id>` clears
every entry of that engine. `engine` is required, so no request clears every engine at once, and it
may name an engine that is no longer configured. Answers:

- `204` when done (clearing an engine with no entries is still `204`);
- `404 not_found` when the named entry does not exist;
- `400 invalid_query` for a missing or malformed `engine`, an empty or malformed `id`, or a
  `network` without `id`;
- `403 cross_origin` unless the request comes from the dashboard's own origin, with the same
  `Origin` or `Sec-Fetch-Site` rule as the proxy's state-changing requests (see
  [Engine proxy](#engine-proxy)); from `curl`, send `Origin: http://<dashboard host:port>`;
- `503 history_unavailable` when history is off or could not be opened.

The request has no body. A removed stream that is still running on its engine is recorded again
when the dashboard next reconnects to that engine's feed, and any play adds it back.

## Peer countries

The stream Peers tab and the broadcast Peers dialog show a flag before each peer address, with the
country name as its tooltip, and credit "IP Geolocation by DB-IP" under the list.

- **Lookups stay local.** The browser asks the dashboard server, which reads the database named by
  `OUTPACE_DASH_GEOIP_DB` into memory at startup (about 8 MB for DB-IP's country file). Nothing
  is sent anywhere else. The browser asks once per address and remembers the answer while the page
  is open, so peer polls do not repeat lookups.
- **No flag** for hidden addresses (private peer mode, or IPv6 peers a broadcast does not report),
  for private, loopback, link-local, shared (CGNAT), documentation, benchmarking, multicast and
  reserved ranges (never looked up), and for addresses the database does not know.
- **Database.** The container image includes DB-IP's
  [IP to Country Lite](https://db-ip.com/db/download/ip-to-country-lite) database, licensed
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), downloaded when the image is built.
  Outside the image, download the `.mmdb` file from that page and point `OUTPACE_DASH_GEOIP_DB`
  at it; DB-IP publishes a new one each month, and a restart picks it up. Without a readable
  database the dashboard runs as before, logs why, shows no flags, and the route answers `503`.

`GET /api/geoip?ip=<a>,<b>,...` takes up to 256 comma-separated addresses (`ip`, `ip:port` or
`[ipv6]:port`; repeated `ip` parameters are merged) and answers each one as sent, with an ISO
3166-1 alpha-2 code or `null`:

```json
{ "countries": { "198.51.100.7:8621": null, "[2001:db8::1]:8621": null } }
```

An empty list, more than 256 addresses or bad percent-encoding answers `400 invalid_query`.

## Engine proxy

The browser talks only to the dashboard. `/e/{engine}/{route}` forwards to `{route}` on the
engine with that id, so `GET /e/home/streams` becomes `GET http://outpace:6878/streams` and
`DELETE /e/home/streams/ace/{id}` stops a stream. Engine URLs can therefore be Docker service
names on a private network.

- **Engines:** only ids from the config file (or `default` for `OUTPACE_DASH_ENGINE`); an
  unknown id is 404 `unknown_engine`. Nothing a visitor sends can make the dashboard connect
  anywhere else.
- **Routes:** only the engine's native prefixes: `/streams`, `/vod`, `/search`, `/lists`, `/channels`, `/playlist.m3u`, `/support`,
  `/broadcast`, `/broadcasts`, `/cast`, `/origin-hls`, `/networks`, `/network-policy`,
  `/engine`, `/properties`, `/events`, `/healthz` and `/metrics`. Everything else, including the AceStream
  compatibility routes (`/ace/*`, `/server/api`, `/webui/*`), is 404 `route_not_proxied`.
  Paths with `.` or `..` segments (also as `%2e`, or next to an encoded slash as in `..%2F`),
  backslashes or `//` are 400 `invalid_path`.
- **Paths and queries** are forwarded byte for byte, never decoded and re-encoded, so ids with
  `:` or `~` and `%2F` inside a segment arrive unchanged.
- **Methods:** `GET`, `HEAD`, `POST`, `PUT` and `DELETE`, plus `PATCH` for `/properties`
  and `/lists/{id}` with one 16-digit hexadecimal list ID. Other methods return 405.
  `POST`, `PUT`, `DELETE` and `PATCH` must come from the dashboard's own pages: `Origin` must name the same host and port
  as `Host` (or, without `Origin`, the browser must send `Sec-Fetch-Site: same-origin`).
  Anything else is 403 `cross_origin`, including `curl` without an `Origin` header; scripts
  should call the engine directly or send `Origin: http://<dashboard host:port>`.
- **Bodies** stream in both directions and are never buffered whole: live TS, HLS playlists and
  segments, and the `/events` feed reach the browser as the engine sends them. Request bodies
  are limited to 1 MiB (413 `body_too_large`), except broadcast ingest (`PUT
  /broadcast/{name}`), which streams through at any size.
- **Headers:** cookies, `Authorization`, `Origin`, `Referer`, `Forwarded`, `X-Forwarded-*`,
  `X-Real-IP`, `Expect` and hop-by-hop headers (`Connection` and the headers it names,
  `Keep-Alive`, `TE`, `Trailer`, `Transfer-Encoding`, `Upgrade`, `Proxy-*`) are not forwarded.
  The engine sees `Host` set to its own address, `X-Forwarded-For` set to the browser's address
  as the dashboard sees it, and `X-Forwarded-Proto: http`. Responses lose `Set-Cookie`,
  hop-by-hop headers, `Access-Control-*` (an engine's CORS grants are for its own origin) and
  headers with effects on the whole dashboard origin (`Refresh`, `Clear-Site-Data`,
  `Strict-Transport-Security`, `Alt-Svc`, `Service-Worker-Allowed`). They gain
  `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox; default-src 'none';
  media-src 'self'`, so engine content never runs as a page on the dashboard's origin, while a
  video opened directly in a tab still plays.
- **Redirects** are never followed. A `Location` inside the same engine (relative, root-relative
  or absolute to the engine's URL) is rewritten to its `/e/{engine}/...` path. A redirect
  anywhere else, such as a stream backed by an external HLS origin on an engine without managed
  HLS, is replaced by 502 `{"error":{"code":"external_redirect"}}` and the target is not passed
  on.
- **Viewers:** closing the browser tab closes the upstream connection, so the engine sees the
  viewer leave. The engine sees every proxied viewer as the dashboard's address.
- **Limits and timeouts:** at most `OUTPACE_DASH_MAX_PROXY_CONNECTIONS` proxied requests at
  once, and at most `OUTPACE_DASH_MAX_PROXY_CONNECTIONS_PER_CLIENT` from one client address
  (503 `too_many_connections` with `Retry-After: 1` beyond either). Connecting to an engine,
  TLS handshake included, times out after 5 seconds. API routes must answer within 30 seconds,
  except `POST /cast/targets/{target}/play`, which gets 90 because the engine starts the stream
  and talks to the renderer before it answers;
  `GET` and `HEAD` on `/streams`, `/vod`, `/origin-hls`, `/events` and `/broadcast`, and
  broadcast ingest, have no such limit, because a cold stream start waits for the engine's own
  startup deadline. On other routes, a response with a `Content-Length` whose engine sends
  nothing for 30 seconds while the browser is waiting is cut off. Media, live streams and event
  feeds have no overall timeout.
- **Errors** are JSON, `{"error":{"code":"...","message":"..."}}`: 502 `engine_unreachable`
  when the engine cannot be reached, 504 `engine_timeout` when it does not answer in time.

## Event feed

`GET /api/events` is one [Server-Sent Events](https://html.spec.whatwg.org/multipage/server-sent-events.html)
feed that merges every configured engine's own `GET /events` feed (the engine's Event Feed wiki
page describes its messages). The dashboard holds one subscription per engine, however many
browsers are open, so a browser needs one connection for every engine instead of one each.

```bash
curl -N http://127.0.0.1:8080/api/events
curl -N 'http://127.0.0.1:8080/api/events?streams=home:ace:0123456789abcdef0123456789abcdef01234567'
```

- **Messages.** Every message has `id:` (the dashboard's own counter, always increasing, the same
  order for every browser), `event:`, one `data:` line with a JSON object and `retry: 3000`. An
  engine message keeps its type (`hello`, `snapshot`, `stream`, `stream_started`, `peer_joined`,
  `peers_changed`, ...) and its data is wrapped with the engine id:
  `{"engine":"home","data":{...the engine's data...}}`. Stream detail (`stream` and the peer
  events) also has `"stream":"<network>:<id>"`, spelled as the browser asked for it. Messages the
  polling fallback built have `"source":"poll"`.
- **The dashboard's own messages.** `feed_hello` comes first, once: every engine's link state,
  which of your streams are followed, and which `streams` entries were ignored (`ignored`: each
  `{"entry":...,"reason":"invalid"|"too_many"}`). `engine_status` reports each engine's link:
  `{"engine":"home","data":{"state":"connected","mode":"sse","error":null,"retry_ms":null}}`,
  with `state` one of `connecting`, `connected`, `reconnecting`, `unreachable` (several attempts
  in a row failed) or `unsupported` (an older engine without `/events`), and `mode` `sse` or
  `poll`. `engine_streams` lists the streams an engine subscription currently covers,
  `engine_removed` follows a config reload that removed an engine, and `lagged` is the last
  message of a feed that fell behind. A joining browser also gets each engine's latest `snapshot`
  at once. After 15 seconds without a message the feed sends a `: keep-alive` comment.
- **Stream detail.** `streams` names up to 32 streams as comma-separated
  `<engine>:<network>:<id>` entries, checked with the engine's rules (`cid:` and `ih:` take 40
  hex digits on `ace`, `key:` 64 hex digits and an optional lowercase label, ids up to 512
  bytes). An entry that fails, or one past the 32nd, is ignored and listed in `feed_hello`; it
  never refuses the feed. Ids are normalized as the engine does it (a bare content id becomes
  `cid:<lowercase hex>`, hex is lowercased, `key:<hex>/<label>` becomes `key:<hex>~<label>`), so
  two spellings of one stream share one engine entry; each browser still sees its own spelling
  in `stream`, and `engine_streams` lists the normalized ids. The dashboard subscribes each
  engine to the union of the streams the open browsers asked for, at most the engine's own
  per-subscriber limit (8), in the order they were first asked for; a stream beyond that limit
  gets no detail (`feed_hello` says which are followed). When the union changes, the engine
  subscription is replaced after a short settle (300 ms of quiet, never more than 2 seconds
  after the first change however often it keeps changing), reading the old one until the new
  one starts, so no event is lost (when the new subscription's `hello` has no `id` there is no
  such point, and the dashboard switches at once rather than forward overlapping events twice).
  Each browser only receives detail for the streams it named;
  everything else goes to every browser.
- **Reconnects.** A lost engine subscription is retried with exponential backoff and jitter
  (0.5 seconds doubling up to 30 seconds, honouring `Retry-After`), reported as `reconnecting`,
  then `unreachable`. The backoff starts over only after a subscription stayed up for 10
  seconds, so an engine that keeps dropping the dashboard right after `hello` (an upstream
  `lagged`, for example) is retried less and less often. Other engines are unaffected. An engine
  feed silent for 35 seconds is reconnected. A joining browser gets an engine's last `snapshot`
  only while that engine is `connected` or polled.
- **Older engines.** An engine that answers `/events` with `404` is marked `unsupported`, and
  the dashboard polls its `/streams`, `/engine` and the requested streams' `/status` and `/peers`
  every 3 seconds instead, publishing `snapshot` and `stream` messages of the same shape. It tries
  `/events` again every 5 minutes, in case the engine was upgraded.
- **Bounds.** At most `OUTPACE_DASH_MAX_EVENT_SUBSCRIBERS` feeds (default 64; more get
  `503 capacity` with `Retry-After: 5`). Each browser has a queue of 256 messages and 8 MiB (the
  frames are shared between browsers, so the byte bound limits what one stalled browser pins); a
  browser that lets either fill is dropped with a final `lagged` (`{"reason":"slow_consumer"}`),
  and `EventSource` reconnects by itself. Engine messages larger than 4 MiB break that engine's subscription (it is
  reconnected). Nothing runs while no browser is connected: the first feed starts the engine
  subscriptions, and they close 30 seconds after the last one ends.
- **Config reloads** add and remove engine subscriptions live; an engine whose URL or `token`
  changed is resubscribed. Engine requests go through the same credential hook as the proxy (no
  credential is sent yet).
- **Shutdown.** Open feeds end at once when the dashboard stops, queued messages or not, and new
  feeds get `503 shutting_down`. The graceful drain waits at most 10 seconds for open connections,
  then closes them. That deadline ends every long request still running, not only feeds (a
  browser that stopped reading): proxied playback, a broadcast ingest upload and any other
  proxied request that has not finished are cut off at that point too.
- **Privacy.** Until the dashboard has authentication, `feed_hello` and `engine_streams` show any
  viewer which streams the other open browsers asked to follow (the union per engine). Anyone who
  can reach the dashboard can already use every engine through the proxy, so this is accepted
  until authentication arrives.

The feed answers `GET` only (other methods get 405) and sits behind the same `Host` guard as every
route.

**Connections per browser.** The dashboard server speaks HTTP/1.1, where browsers allow about six
connections per host, shared by every tab. A feed held open by each tab would soon leave none for
the app's other requests, which would then hang. So the app keeps it to one: the visible tabs of
one origin elect a leader over a `BroadcastChannel`, and only that tab holds `/api/events`, asking
for the union of every tab's streams and relaying each message to the others (a tab that joins
gets the current link states and the last snapshots at once). When the leader closes, is hidden
or crashes, another tab takes over (at once, or after three missed one-second heartbeats). The
tabs that notice first ask for a leader and wait a random 150 to 300 ms. A stalled leader
can answer during that window and keep the lead. If two tabs take over together, all tabs
follow the one with the lower tab ID, regardless of which heartbeat arrives first. The new
leader waits briefly before opening so it can ask for every tab's streams at once. A tab
hidden for 5 seconds gives up its share and takes it back when shown; when every tab is hidden
there is no feed at all. Browsers without `BroadcastChannel` get one feed per visible tab. Tabs
of different dashboard builds use differently versioned channels and do not share a feed.

Changing the requested streams keeps the same leader and engine link states. The leader waits
250 ms for changes to settle and reopens `/api/events` only if the resulting stream query differs.
A new connection starts with fresh snapshots, and a tab that joins gets the last snapshots
replayed. As a result, `feed_hello` and each engine's `snapshot` can arrive more than once.
Both are idempotent: they describe the whole current state, so a consumer
replaces its state with them instead of adding to it (the app drops a snapshot identical to the
last one it delivered for that engine). `EventSource` only delivers named events it listens for,
so the leader relays the types the app knows plus any other type a tab subscribes to by name; a
type no tab names is not relayed. The app uses it for the "Live updates" indicator in the sidebar (whether the selected engine
is followed live, polled or not reachable) and for the Overview (see [Live updates](#live-updates)); the
other pages still poll their data.

### Live updates

The Overview reads an engine from the merged [event feed](#event-feed) instead of polling
it when the dashboard server follows that engine through the engine's own `/events` (`engine_status`
`connected`, mode `sse`) and the browser's feed is open:

- The stream list and the session counts come from the engine's `snapshot` every second.
  So do the traffic totals (`traffic`), on engines that report them. `/engine` is still polled
  every 30 seconds for what snapshots lack (memory, version, uptime and feature flags).
- Broadcasts are not on the feed: the Overview polls `GET /broadcasts` every 5 seconds once
  `/engine` has answered. It never asks an engine that reports broadcasting off, stops after the
  404 of an engine without the route, and pauses while the engine is not answering.
- Status and peers come from `stream` messages. The monitor asks the feed for detail on the
  streams of those engines in list order, at most 8 per engine (the engine's limit) and 32 in all;
  the selected stream moves to the front only when its engine has more streams than that, so
  selecting a stream does not reopen the feed. Status, Peers and Charts of a stream with detail
  update every second and are not polled.
- A stream without detail (past the limit, or not yet followed after the list changed) keeps
  polling its status. So does everything of an engine the server polls itself (`unsupported`,
  older engines without `/events`): the browser keeps polling it as before rather than asking the
  server to poll it too.
- An engine stays live while its snapshots keep arriving, including snapshots identical to the
  previous one (an idle engine sends the same snapshot every second; the app does not re-process
  it, but it still counts as a sign of life). A stream stays live while its `stream` messages keep
  arriving.
- The monitor falls back to polling, from the data the feed last gave, when the browser's feed
  reconnects, when `engine_status` says the server lost the engine, when no snapshot (or, for one
  stream, no `stream` message) has arrived for 3.5 seconds, and at once for a stream the server
  says it does not follow (`followed: false` in `feed_hello`, or missing from `engine_streams`,
  for example when other tabs fill the engine's 8 slots). It switches back as soon as the engine's
  next snapshot arrives (for one stream, its next `stream` message). A poll still in flight when
  the feed takes over is cancelled, so its older answer never replaces feed data. Nothing is
  fetched twice while the feed is live.

The development mock (`OUTPACE_DASH_MOCK=1`) serves a moving feed on `/api/events`: `home` is
followed live (a snapshot and the requested streams' detail every second), `nas` is polled and
`office` is unreachable. For Settings, `home` answers `GET /properties`, takes `PATCH
/properties` and `POST /properties/save` against an in-memory API layer (reset when the server
restarts), and `nas` predates it (404), so it shows the configuration summary instead. TVBus is
on for `home`, which also runs a synthetic TVBus stream, and off for `nas`. With the cookie `outpace-dash-mock-feed=idle` every message repeats its
first data exactly, like an engine where nothing changes (the end-to-end tests use it).

## Using the dashboard

- **Sections:** grouped as **System** (Overview, Engine, Settings), **Watch** (Play, Search,
  Lists, Cast devices) and **Broadcast & seed** (Broadcasts, Support sources), in that order. Opening the dashboard (`/`) lands on Overview. On a phone, Overview, Play, Search and
  Broadcast are in the bottom tab bar and the rest are under More, in the same groups.
- **Collapsible sidebar:** on tablets and desktops, the **Collapse** button at the bottom of the
  sidebar shrinks it to an icon rail and **Expand sidebar** brings it back. In the rail, labels
  show as tooltips (and stay the entries' accessible names), the status dots open the full status
  lines, and the engine switcher, theme and Now playing entry stay one click away. The choice is
  remembered per browser.
  While a stream plays in the browser, a **Now playing** entry with its name (truncated; the full
  name and id on hover) sits at the bottom of the sidebar, above the server status, and at the
  top of the More sheet on a phone. It opens the stream's own page, `/watch`, and goes away when
  the player closes. With several streams open, each has its entry, which docks that one.
  An entry is disabled, with the setting that turns it on, when the selected engine's
  `GET /engine` summary reports its feature off: Search (`search_sources`, or `search` before engine v1.9.0,
  `OUTPACE_COMPAT_ACESTREAM_SERVICES=1`), Broadcasts (`broadcasts`), Support sources
  (`support_sources`, set `OUTPACE_SUPPORT_SOURCES`) and Cast devices (`cast`,
  `OUTPACE_ENABLE_CAST=1`). Engines that
  don't report a flag keep the entry, and its page explains what it finds. The navigation
  rechecks the flags every minute.
- **Overview** (`/overview`, also where `/` lands): traffic KPIs, then one activity table of
  everything active on the selected engine. The KPIs are download (split into swarm, for played
  and seeding streams, and ingest, from broadcast producers), upload (split into relay, from
  played streams, broadcast and seeding), upstream peers with peers served, sessions against the
  admission limit, viewers and memory. Rates come from the engine's `traffic` totals
  (`GET /engine`, and every second from the event feed); an engine without them (releases
  before them, such as 1.5.1) gets the sum of the table's rows instead, marked "sum of rows",
  with no seeding part. The activity table lists played streams and broadcasts that have a producer attached or
  serve a peer (idle broadcasts are only on the Broadcasts page), with a Kind column and filter
  chips (All, Played, Broadcasts; the choice is remembered in this browser). Shared columns: In
  (swarm download, or ingest for a broadcast), Out (upload), peers (upstream, with served in
  brackets), viewers, outputs (how it is watched: `ts`, `hls`, `timeshift`, `cast`, on engines
  that report them), state, bitrate, buffer and how far it is behind live, blank where they do
  not apply to a broadcast. Bitrate and outputs show on wide screens (and in the detail). On a
  desktop the rows are a table in a pane about 2/5 of the window tall (less on short windows),
  which scrolls its rows under a fixed header, and the selected row's detail fills the space
  below it. Click a column header to sort by it (numbers largest first, text A to Z; click
  again to reverse; unknown or blank values last). The sort is remembered in this browser and
  also orders the rows on a phone and tablet, where a row opens the detail in a bottom
  sheet. A broadcast's detail has an Overview tab (producer and its uptime, ingest and upload
  rates and totals, pull source state, catalog registration and key name, content id) and a
  Served peers tab (the peers the engine serves it to, as in Broadcasts), with a link to
  Broadcasts, where it is managed. A played stream's detail has an Overview tab (every status
  field, including the typed failure code and two counts of forward skips: Evicted gaps, past
  pieces no peer still had, and Late skips, after falling too far behind live, which needs engine v1.8.0 and shows a dash before
  it), a Viewers tab (each viewer's address and when it
  joined; viewers playing through the dashboard are marked "this dashboard", see
  `dashboard_address` below), and a Peers tab: every swarm peer the stream downloads from (from
  the engine's `GET /streams/{network}/{id}/peers`), with its address and port (and a country
  flag, see [Peer countries](#peer-countries)), direction (in or
  out), how it was found (discovery, PEX, source announce, warm cache, incoming), client version
  and platform codes, hops from the broadcaster, choke and interest flags both ways (D
  downloading, d choked by the peer, U uploading, u interested but choked by us, S the
  broadcaster), advertised piece window, share of the requested pieces it has, average piece
  delivery time (from requesting a piece to having it), a warning with the number of requests in a
  row it let time out, download and
  upload rates (bytes per second), bytes downloaded and uploaded, and how long it has been
  connected. On a desktop the peers are a table sorted by download rate (click a column header to
  sort); when the window is too narrow for every column, the piece window, hops, uploaded and
  connected columns drop out in that order (the stacked rows and the wider table keep them). On a
  phone and tablet the peers are stacked rows with a sort menu. Delivery time and timeouts need
  engine v1.7.0; with an older one, and before a peer has delivered a piece, the time is a dash. In private peer mode the engine
  hides peer addresses and the tab shows them as hidden. An engine older than the peers route
  shows a "not supported by this engine" notice; a stream that stops while the tab is open shows
  as ended. The tab is loaded and polled (every 2 seconds)
  only while it is open; a stream on the live feed gets its peers from there instead. A Pieces tab draws the live piece window near the live edge (from the
  engine's `GET /streams/{network}/{id}/pieces`, at most 512 pieces) as a strip of squares,
  oldest first: played (a small square), held (downloaded, waiting for output; a solid square),
  requested (in flight; a ring), missing (a thin hollow square) and evicted (no connected peer can
  serve it; a square crossed by an X), so the states differ by shape as well as color, with a
  count per state, the playback position (outlined) and live head (dashed outline). Tap a piece,
  or focus the strip and use the arrow keys, to read its number, state and how many peers it is
  requested from. Below the strip are the window bounds: playback
  position, pieces ready after it, delivered piece, live head, request head, the range the peers
  advertise, pieces in flight and the snapshot's age. Screen readers get the same as one
  sentence. A Log tab lists the stream's recent events, newest first (from the engine's
  `GET /streams/{network}/{id}/log`): starts and stops with their reason and error, phase
  changes, stalls with how long media stopped, recoveries, upstream reconnects, and peers
  joining and dropping (addresses hidden in private peer mode), each with its age and clock
  time (relative times keep advancing while the tab is open), and filter chips by type. It reads
  only the new entries on each refresh (`?since=`). After an engine restart the new run's events
  follow the ones already shown (the engine numbers events from its start time), and the list
  starts over only if the engine's clock was set back. It marks where the engine's log cap
  dropped entries and keeps the newest 500 in the browser. Both tabs refresh every 2 seconds while open and the
  browser tab is visible, and back off (up to 30 seconds) while the engine fails to answer. An
  engine older than either route shows "Not available on this engine version". Kill force-stops a stream on its engine after a confirmation. Play
  opens the Now playing page with the player on that stream and engine (a link,
  `/watch?engine=<id>&network=<network>&id=<stream id>`, so a middle click opens it in a new
  tab), or asks where it opens when another stream is playing (see Several streams). Cast opens a picker with the renderers
  of the stream's engine (see Cast devices); it is left out for engines that report casting off.
  The Charts tab draws the selected stream's last 10 minutes: download and upload (bits per
  second), peers connected and served, the server-side buffer, and how far it is behind live, one
  small chart each with a tooltip and the latest, lowest and highest values written out. The
  history is kept in the browser tab (at most 600 samples, one per second), sampled whichever
  detail tab is showing; it starts over when another stream is selected, when the stream's session
  restarts, and when its engine restarts, and it is lost on reload. A pause of more than 5
  seconds between updates (the engine stopped answering, the browser tab was hidden) shows as a
  break in the lines, and the note under the charts says whether updates are live, polled or
  paused. The charts library is loaded
  only when the tab is first opened. An engine on the live feed updates every second (see
  [Live updates](#live-updates)); otherwise its list refreshes every 3 seconds and the selected
  stream every 2, only while the tab is visible. An engine that does not answer gets a banner and
  is retried every 15 seconds; its streams stay dimmed after one failed check and disappear after
  two; so do its active broadcasts, which never count toward the KPIs while dimmed. The download
  and upload totals draw the last three minutes of totals (60 samples, one every 3 seconds).
  In the table and in the summed fallback, a stream's download rate is the engine's measured
  rate and its upload rate is the engine's own `upload_bps` on engines that report it; on older
  engines it is computed from the change in each stream's uploaded bytes between refreshes, so
  it appears after the second refresh.

- **Operations pages:** each shows the selected engine and polls every 5 seconds while the tab
  is visible (every 15 seconds while the engine's last request failed). Sections for a feature an engine reports as off (in its
  `GET /engine` summary) show a notice instead; engines older than that summary show what their
  other routes report and mark the rest "not reported by this engine version".
  - **Support sources:** one row per declaration with its state, attempts, emitted bytes, retry
    delay and reason; Start (or Restart after an error) and Stop, with a confirmation step for Stop.
  - **Engine** (`/engine`): one page for the engine and its network. The line at the top shows
    health, uptime, sessions against the admission limit, viewers, inbound peers accepted since
    start and cached DHT nodes. Below, panels in even rows (two across on a
    desktop, three on a wide screen) show the engine (version, platform, build, running streams,
    networks), listen addresses (with copy buttons), memory counters, DHT health, inbound
    reachability, port mapping state, network policy (peer mode, allowlist size, outbound proxy
    mode and path, provider networks) and, for engines with direct video, its CORS state, with
    relative times such as "3 min ago". An on/off list of the
    engine's features closes the page. An unreachable engine shows its error once. Its
    configuration is under Settings.
    While the managed origin HLS relay is on (`OUTPACE_MANAGED_HLS=1`), an **Origin HLS relay**
    section shows its active viewer count. The engine never lists relay tokens, so stopping a
    viewer takes its token or `stop_url`, pasted in, with a confirmation step.
  - **Cast devices:** the DLNA/UPnP renderers each engine found on its own network
    (`GET /cast/targets`, needs `OUTPACE_ENABLE_CAST=1` on the engine), with their transport
    state and the stream each one is casting. Each renderer's status refreshes every 5 seconds;
    the renderer list does not poll, because a list request after the engine's 60-second cache
    can start a new network search: Refresh searches again. Stop asks for confirmation and
    stops whatever the renderer is playing; it shows while the renderer may be playing something,
    which includes a status that cannot be read.
    The form above the list casts a pasted id or link, `tvbus://` included (a bare hash can be
    treated as an infohash), to a chosen renderer.
    The proxy waits up to 90 seconds for a cast play. A cold stream can outlast even that; the
    dashboard then asks you to check the renderer's status and retry if nothing plays. The dashboard sends the engine only the
    stream's network and id; the engine gives the renderer its own stream URL, so renderers
    never fetch through the dashboard and need to reach the engine's `OUTPACE_BIND` address
    (a loopback bind fails with an explanation). Engines that report casting off, or predate it,
    show a notice instead.
- **Settings** (`/settings`): the selected engine's runtime properties, from
  `GET /properties?meta=true&layers=true` (Outpace engines with runtime properties,
  outpace-stream/outpace-engine#760). Properties are grouped by top-level scope (`engine`,
  `http`, `stream`, `peer`, ...): a list with counts beside the page on wide screens, a select on
  phones (`?group=<scope>` links straight to one). The filter matches the property path, its
  `OUTPACE_*` variable and its description; **Changed only** hides properties still at their
  built-in default. Each row shows the value formatted by type and unit (byte sizes, durations,
  on/off; secrets only as Set or Not set) and, under the name, where it comes from (the built-in
  default, the image defaults file, the config file, the environment, the command line or the API)
  and what a change does on this engine version, from `meta.applies`
  (outpace-stream/outpace-engine#778): **applies now** (when Apply returns) or **applies on
  restart** (it stays pending until the next start). Expanding a row shows its
  description, default, variable, type, how a change applies, the registry's **planned** class
  (`live`, `reload` or `restart`, how later engine versions will apply it), and the value each
  layer sets when there is more than one, with the one in use marked. Engines that predate `meta.applies` say nothing
  about that on the row, only in a notice and the planned class in the expanded row. The config file path and revision are
  shown above the list. Engines without `/properties` (404, older releases) show their
  `GET /engine` configuration summary in the same rows instead, read-only.

  **Changing properties.** Each property the engine reports as writable has an Edit button
  (rows with `api_writable: false` stay read-only). The control follows the type: a switch for
  booleans, a number with its unit, a select for enums, a list editor, JSON for maps and text
  for the rest. Secrets are write-only: **Set new value** opens an empty password field and
  **Clear** removes a value set through the API; the current value is never shown. Edits are
  collected into one batch, and the bar at the bottom shows how many there are, with
  **Discard** and **Apply**. Apply sends one `PATCH /properties` with `if_revision` set to the
  revision the batch started from, so nothing is overwritten silently: if another client wrote
  in between, nothing is applied, the page reloads the properties, lists what changed and keeps
  your edits for another Apply. Values the engine refuses are marked on their rows and listed in
  the bar. After Apply, the answer lists what applied now, what needs a restart and what is held
  behind a pending change. Changes that did not apply at once are marked **pending** and need an
  engine restart (the dashboard cannot restart an engine). Values set
  through the API last until that restart unless they are saved. **Save to config file** calls
  `POST /properties/save`, which writes the API values (and those already in the file) to the
  engine's config file, then warns about each saved property the environment or `--set` still
  overrides after a restart. An engine that lists its properties but does not accept `PATCH
  /properties` refuses the first Apply (404 or 405); the page then says so and switches to the
  read-only view for that engine. Save works the same way: on an engine without the save route,
  the first Save shows a notice and the button goes away.
  The **Engines** group under Dashboard lists the engines from the dashboard's own config file
  with their reachability, version and public URL, and reports an invalid config file.
- **Engine:** the dashboard shows one engine at a time. The switcher at the bottom of the
  sidebar, next to the theme button (top bar on a phone), lists the configured engines with a
  reachability dot and version. The engine is part of the URL (`/streams?engine=home`, using the
  engine id), so links keep it, and your last choice is remembered in this browser. With neither,
  or when that engine is no longer configured, the first reachable engine is shown.
- **Broadcasts:** lists the selected engine's broadcasts with
  their state, active producer and how long it has been attached, pull source status, catalog
  registration, ingest (down) and upload rates with totals since the broadcast loaded, served
  peer count, and the content id, catalog content id and key name in full, each with a copy
  button. On a desktop each row has a **Delete** button (in a narrower window, Delete is in the row's
  menu), which asks you to type the name. Engines older than these fields show dashes. Click the Name, Status (ingesting first) or Peers header to sort, and
  again to reverse; on a phone a **Sort by** picker does the same. The choice is remembered in
  this browser. The peer count (or **Peers** in a broadcast's menu) opens the peers
  the engine serves that broadcast to (`GET /broadcast/{name}/peers`, polled every 2 seconds
  while open): address (with a country flag, see [Peer countries](#peer-countries)), client, choke and interest flags, upload rate, bytes uploaded and
  connection time, sortable by column (a **Sort by** picker on a phone). Only peers fetching directly from the engine are listed,
  not viewers further down the swarm, and the engine reports only IPv4 addresses, none in private
  peer mode. An engine without the route shows a dash for
  the count and a notice in the dialog. You can create a broadcast (an empty `PUT /broadcast/{name}`, which creates the identity
  without media, optionally with a pull source). Creating is not side-effect free: the engine
  starts announcing the broadcast on its trackers, publishes its key name when key names are on,
  and registers it with the catalog when `OUTPACE_BROADCAST_CATALOG_REGISTER=1` (the dialog then
  shows the irreversible catalog warning) or the name's profile sets `register: true`, which the
  dashboard can't see. Entering an existing name just shows its ingest URLs. You can also set,
  replace (the new source is tried first; the old one is detached only on a conflict) or stop an
  HTTP pull source,
  register it with the AceStream catalog (irreversible, behind a warning), view its key name and
  publishing state, and delete it (you type the name to confirm). **Ingest URLs** shows the RTMP
  server and stream key, the SRT caller URL (when the engine has an SRT listener; the passphrase
  stays a placeholder) and a `curl` command for raw HTTP ingest. Hosts come from the
  [address](#link-addresses) picked in the dialog (publishers can't go through the dashboard, so
  that choice uses `public_url`) and ports from its `GET /engine` listen addresses; a loopback RTMP listener is
  flagged. Broadcast profile settings (title, bitrate, key names) stay in the engine's
  `OUTPACE_BROADCAST_OPTIONS`. The section shows a notice instead when an engine has broadcasting
  off, predates `GET /broadcasts`, or is unreachable.
- **Theme:** dark by default; light or "follow the system" can be picked from the sidebar footer
  or the More sheet, and is remembered in this browser.
- **Play** (`/play`): the stream input, its actions and the history, with no tabs. Play takes a
  content id, `acestream://` link, magnet link, infohash (`ih:<hash>`, or a bare hash with "Treat as an
  infohash"), key name or `tvbus://` link (see [TVBus](#tvbus)), for the selected engine. Every stream, in the Play form, the history and
  the search results, has three actions: **Watch in browser** plays the engine's native HLS
  (`/streams/<network>/<id>.m3u8`) through the proxy (or straight from the engine, see
  [Direct video](#direct-video)) on the Now playing page; **Start headless** warms the stream up
  with no viewer (`POST /streams/<network>/<id>`, kept about a minute by the engine) and follows its
  phase; **Open in VLC** is a `vlc://` link to the engine at the [address](#link-addresses) picked
  in the engine switcher (VLC registers the handler on iOS and Android, desktop installs usually do not).
  Below the Play form is the **History**: every stream the dashboard's engines played (see
  [Play history](#play-history)), newest first, with its name, engine, when it was last played and
  how often, refreshed every 10 seconds (40 rows at first, more with **Show more**).
  **Search history** finds entries by name, id or engine, in any case and without minding accents,
  among all the entries the server keeps and not only the recent ones on screen. A row of an
  engine no longer configured keeps its place but has no actions. Each row has a remove button
  (its accessible name is "Remove <stream> from history"), and **Clear history** beside the list header (shown whenever an engine is selected)
  clears that engine's entries after a confirmation that names the engine and how many entries
  go. Focus moves to the next row after a removal, and to the list heading after a clear. The list
  updates at once and refetches afterwards; a removal the server refuses comes back with the
  reason shown above the list.
- **Now playing** (`/watch`): the stream playing in the browser. One line names the stream and
  its engine and holds **Pop out**, **Open in new tab** and **Stop**; the video under it takes the rest of the page at
  its own aspect ratio (full screen on a phone). Under the video a strip shows live stats for this
  stream: state, peers, download and upload rate, how far it trails the live edge, the piece it
  plays against the live head, the engine's buffer, upstream reconnects and viewers. On engines
  that report cushion details, the buffer shows startup prebuffer progress, then queued media
  and any retained HLS duration. The Buffer chart plots these durations separately. A healthy
  live stream can have an empty output queue. These numbers describe media held by the engine,
  and the browser player manages its own buffer. The stats come
  from the event feed when the dashboard server follows the engine, else from the stream's status
  every 2 seconds, and stop while the browser tab is hidden or the player is popped out. Every
  Watch in browser (Play, its history, Search, Lists, the Overview's Play) opens the page while
  nothing else is playing. Leaving it
  moves the player into the pop-up; coming back (the Now playing entry, or **Expand**) docks it
  again. **Stop** stops playing in this browser only (the engine keeps the stream for its other
  viewers) and goes back to Play with focus on its stream input. When every stream is in a
  pop-up, the page lists them, each with **Show it here**. A `/watch?id=...` link opens that stream; one whose engine is not configured, or whose
  network is invalid, is not opened: the page says why and drops the stream from the URL. Reloading
  the page plays its stream again (other pop-ups are not restored). With nothing playing, the page
  says so and links to Play. Old `/play?tab=...` and `/play?id=...`
  links are not redirected.
- **Lists** (`/lists`, under More on phones) uses the selected engine’s
  [channel list API](https://github.com/outpace-stream/outpace-engine/pull/925).
  Set `OUTPACE_ENABLE_LISTS=1` on a compatible engine and restart it. Search services can
  stay off. Add a public HTTP(S) subscription or upload M3U, W3U, CSV or plain text
  (1 MiB including the JSON wrapper). The engine stores subscription URLs, including any
  query tokens. Anyone with dashboard access can manage them. Pick a list beside the channels
  (from a menu above them on narrower screens); the menu next to its name refreshes, renames or
  removes it. Filter channels by name as you type and by group, then choose Watch. On a wide
  screen the channels flow into two or three columns. **Download M3U** saves the filtered
  selection, and **Copy M3U URL** gives IPTV clients the live export. Both use the [address](#link-addresses) picked in the engine
  switcher, for the export itself and for every link in it (the engine's `base_url` parameter). Pick
  one those clients can reach.
- **Search** (`/search`): finds streams by name through the selected engine, in one or more
  **search sources**. AceStream is the only source engines have today. Tick the sources to search
  under the text box: all of them are on at first, the choice is remembered in this browser for
  each engine, and at least one stays on. A source that is turned off on the engine is shown but
  cannot be picked. Every result names the source it came from, and **Load more** fetches the next
  page. When a source fails or needs a pause, the page says so and still lists what the others
  found. Choosing sources needs engine v1.9.0 or newer (`GET /search/sources` and
  `GET /search/streams`); with an older one AceStream is listed as the only source and the page
  uses `GET /search`. The navigation entry is disabled when no source is on
  (`OUTPACE_COMPAT_ACESTREAM_SERVICES=1` turns AceStream on), and the page says so when opened
  anyway. Every result has the same three actions as Play: **Watch in browser** opens the stream on
  the Now playing page (on the same engine), **Start headless** follows the start on the Search
  page, and **Open in VLC**. The results appear with the first search
  and, like the Play history, flow with the page.
- **Several streams:** watching another stream while one is open asks where it goes: **Open
  another pop-up**, **Open in a new tab** (the stream's own `/watch` address, a full dashboard
  where it can be popped out, sent to full screen and so on), or **Replace** one of the open
  streams, in that stream's place. There is no limit on how many play at once. Each one is a
  separate viewer of its engine, with its own sound. Watching a stream that is open already shows
  that player instead of starting a second one.
- **Pop-up player:** playback belongs to the dashboard, not to a page. Leaving the Now playing
  page while a stream plays (sidebar, phone tab bar, More sheet, or **Pop out** in the player's
  header, the way out of the full-screen player on a phone) moves the player into a floating
  pop-up that keeps playing without reloading. Drag it by its title bar (or focus the title bar
  and use the arrow keys) to anywhere inside the window; it never covers the phone tab bar. Using
  a pop-up brings it in front of the others. Resize it from any edge or corner, with Shift and the
  arrow keys on the title bar, or with the last header button on a touch screen: the video keeps
  its own aspect ratio (16:9 until the stream reports its size), the pop-up is at least 280 px
  wide (less only on a narrower window) and at most what fits the window, and a smaller window
  shrinks it to fit until there is room again. The size is remembered in this browser and the
  place for the browser tab session. A new pop-up opens there, or in free space beside the others
  while there is any. On touch screens the buttons sit on one row below the title, 44 px tall,
  sharing the row's width. The buttons: **Expand** (docks it on the Now playing page; a player
  docked there goes to its pop-up), **Open in new tab** (moves the stream to a tab of its own),
  mute, fullscreen, **Stop stream** (asks first, then force-stops the stream on its engine like
  the Overview's Kill action) and **Close** (stops playing here only; the engine keeps the
  stream). Escape moves focus from the pop-up back to the page.
- **Browser playback limits:** the engine's HLS keeps the source codecs, and most browsers cannot
  play AC-3, E-AC-3 or MPEG Layer II audio, or HEVC video. When the player detects that (from the
  codecs in the stream and the browser's answers, or a decode error), or the stream is an
  external HLS origin the dashboard does not relay, it shows the engine's own URL with Copy URL
  and Open in VLC (a `vlc://` link, which needs a registered handler: VLC registers one on iOS
  and Android, desktop installs usually do not, so copy the URL there) instead. These use the
  [address](#link-addresses) picked in the engine switcher. The dashboard doesn't relay external origins,
  so for those pick an address of the engine itself (**Change address** opens the setting). Cast opens the renderer picker for
  the stream's engine. Audio normalization on the engine,
  or managed HLS for origins (`OUTPACE_MANAGED_HLS=1`), makes those streams play in the browser.

### TVBus

[TVBus](https://github.com/outpace-stream/outpace-engine/wiki/TVBus) is a second peer-to-peer
network, off by default in the engine. Turn on `tvbus.enabled` in Settings (or set
`OUTPACE_ENABLE_TVBUS=1` on the engine) and restart the engine. It needs
engine v1.8.0 or newer.

Paste `tvbus://<id>` into Play or Cast devices. The id is case-sensitive; the scheme is not. When
the engine's `GET /networks` says TVBus is off, the page says so, links to the setting and sends
nothing to the engine. While that answer is loading or unavailable the page makes no such claim and
the engine decides.

A TVBus stream shows up in Overview, the history and Now playing like any other. It has no title,
so its id stands in for the name, except when it is played from Lists or from a history entry that
took its name from a channel list (see [Play history](#play-history)). The Peers and Pieces tabs
and the live position need engine v1.9.0 or newer; with an older one the tabs say so and the live
position shows as a dash. No search source finds TVBus channels yet.

### Link addresses

An engine often has several addresses, and which one works depends on where the player is: at
home, on a VPN such as Tailscale, or behind NAT. **Open in VLC**, **Copy URL**, **Download M3U** and
**Copy M3U URL** use one of them. Pick it in one place for all of them: open the engine switcher
(at the bottom of the sidebar, or in the top bar on a phone) and choose **Address in links**.
Hover over a button to see the address it uses.

| Entry | Address |
| --- | --- |
| Automatic | The first that applies: the engine's adapter on the network you opened the dashboard at, `public_url`, the dashboard itself. |
| Configured address, or its name | `public_url` and `addresses` from the config file. |
| The name you gave it | A saved address, see below. |
| Engine network | The engine's other network adapters. In a container these are the container's. |
| Through this dashboard | `<dashboard address>/e/<engine>`. Works wherever the dashboard does, but the video passes through the dashboard's machine. |
| Localhost | For a player on the engine's own machine. |
| Public IP | The IP the engine's peers or router see. It works only with port forwarding for the HTTP port, which exposes the engine's API without a login. Hidden when the engine uses a proxy, but a VPN exit address can still appear. |

For example, with the dashboard open at `http://192.168.100.29:8080` and an engine that has
`192.168.1.19/24` and `192.168.100.25/24`, Automatic uses `http://192.168.100.25:6878`. The match
is for IPv4 addresses, not for a dashboard opened by name.

To add an address, open **Address in links**, choose **Add or remove addresses**, and enter a name and an
`http://` or `https://` URL. The list then shows both. Saved addresses are kept on the dashboard, so
every browser and device that uses it sees them, up to 16 per engine. Save the same URL again to
rename it. A saved name also replaces the built-in one when the engine already has that address.
Saving needs [persistence](#persistence); without it, use `addresses` in the config file.

- The choice applies to all of the engine's links, including the ones inside a downloaded M3U, and
  to the broadcast ingest URLs. Each engine has its own. It is remembered in this browser, separately
  for each address you open the dashboard at.
- The setting asks each address for an answer from this browser and shows **Responds** or **No
  answer**. That says nothing about other devices. A dashboard on `https://` cannot check `http://`
  addresses, so those show nothing.
- **Cast** has its own choice, **Address for the TV**. Keep it on Automatic unless casting fails: the
  engine then uses its address towards the TV. The TV itself fetches the video, so an address only
  your phone can reach (a VPN) does not work there.
- Engine network entries, the cast choice and correct links in an M3U that goes through the
  dashboard or HTTPS need an engine with `http_addresses` in `GET /engine` (v1.9.0 or newer).

`GET /api/addresses` answers `{"addresses": [{"engine", "name", "url"}]}`. `POST /api/addresses`
with one such JSON object saves or renames an address, and
`DELETE /api/addresses?engine=<id>&url=<url>` (the `url` percent-encoded) removes one. Both answer
with the new list and must come from the dashboard's own origin. Errors are
`{"error": "<code>", "message": "<text>"}`:

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `invalid_address`, `invalid_query` | a bad name, URL or parameter |
| 403 | `cross_origin` | the request came from another site |
| 404 | `unknown_engine`, `not_found` | no such engine, or nothing to remove |
| 409 | `too_many_addresses` | the engine already has 16 |
| 500 | `addresses_failed` | the database failed |
| 503 | `addresses_unavailable` | persistence is off or could not be opened |

### Direct video

By default every byte of video goes through the dashboard: the browser asks the dashboard, the
dashboard asks the engine. For an engine far from the dashboard host, for example on another
site, that costs a round trip and the dashboard host's bandwidth. Setting `direct_video = true`
on its `[[engine]]` makes the browser load the HLS manifest and segments straight from the
engine's `public_url` (`<public_url>/streams/ace/<id>.m3u8`). Warm start, status polling and
every other API call still go through the dashboard.

The engine has to allow the dashboard's origin to read its media, with the exact address you
open the dashboard at (scheme, host and port, no path):

```dotenv
OUTPACE_MEDIA_CORS_ORIGINS=https://dash.example.com
```

- This needs an engine with media CORS (`OUTPACE_MEDIA_CORS_ORIGINS`). The Engine page shows a
  Direct video section for these engines and warns when the engine reports no allowed origin, or
  does not report the setting at all.
- The viewer's browser must reach `public_url` itself, so the engine cannot stay on a private
  Docker network for these viewers. A public host name also needs `OUTPACE_ALLOWED_HOSTS` on the
  engine.
- If the browser cannot load the manifest directly, the player works out why before saying
  anything. It starts the stream through the dashboard and sends the engine's `public_url` a
  request that needs no CORS:
  - the dashboard cannot reach the engine either (or the engine refuses the stream): the engine's
    error is shown, as without direct video;
  - the stream is an external HLS origin the engine redirects to (managed HLS off): the external
    source panel is shown, since that host refused the browser, not the engine;
  - the browser reaches `public_url`: the engine refused the dashboard's origin, so the player
    shows the origin to copy for `OUTPACE_MEDIA_CORS_ORIGINS` (and mentions
    `OUTPACE_ALLOWED_HOSTS`);
  - the browser cannot reach `public_url`: the player says so.

  Both of the last two offer **Play through the dashboard instead**, which uses the proxy for that
  engine until the browser tab session ends; the player then offers **Try direct again**. Safari's
  native HLS player does not use CORS, so there a failure the browser can reach shows the usual
  playback fallback with the same **Play through the dashboard instead** action.
- A dashboard on `https://` cannot load video from an `http://` engine (browsers block mixed
  content), so the player uses the proxy automatically and says why, and the Engine page's Direct
  video section says so too. Put the engine behind `https://` to use direct video there. Loopback
  engines (`http://localhost`, `127.0.0.0/8`, `[::1]`) are exempt, as browsers allow them.
- The engine then sees each viewer's own address instead of the dashboard's.

## Security

There is no authentication yet. Anyone who can reach the dashboard can control every
configured engine through the proxy: stop streams, start broadcasts, cast, and see viewer
addresses. They can also remove the dashboard's play history and change the saved
[link addresses](#link-addresses), which others then see in their address setting. They cannot add engines or change
where the dashboard connects. Keep it on loopback or a trusted network.

The dashboard protects itself against other web pages open in the same browser:

- **DNS rebinding.** Every route answers only `Host` names an attacker cannot point at your
  machine: IP literals, `localhost` and `*.localhost`, single-label names (Docker service names,
  LAN host names), and names under `.local`, `.internal`, `.home.arpa`, `.lan` and
  `.localdomain`. Any other name gets 403 `host_not_allowed` (logged at the 1st, 2nd, 4th, 8th,
  ... refusal). If you reach the dashboard by a DNS name, for example through a reverse proxy,
  add it to `OUTPACE_DASH_ALLOWED_HOSTS`, and make the reverse proxy pass the browser's `Host`
  through (nginx: `proxy_set_header Host $host;`), or every `POST`, `PUT` and `DELETE` fails the
  same-origin check. The single-label and suffix rules trust your local
  DNS resolver; on networks you do not trust, set `OUTPACE_DASH_HOST_CHECK=strict` and list your
  names explicitly. These are the same rules as the engine's `OUTPACE_ALLOWED_HOSTS` and
  `OUTPACE_HOST_CHECK`.
- **Cross-site requests.** Proxied `POST`, `PUT` and `DELETE` requests, `DELETE
  /api/history`, and `POST` and `DELETE /api/addresses`, must come from the dashboard's own origin (see [Engine proxy](#engine-proxy)).
  The engine's own cross-site check cannot help here, because the proxy does not forward `Origin`.
- **No open proxy.** Only configured engines, only native engine routes, never a redirect to
  another host. Engine URLs with `.`, `..`, empty or encoded-dot segments in their path are
  rejected when the config is loaded.
- **Fair share.** One client address (an IPv4 address or an IPv6 /64) can hold at most
  `OUTPACE_DASH_MAX_PROXY_CONNECTIONS_PER_CLIENT` proxied requests (default 32), so a page that
  opens streams and never reads them cannot take every slot. Behind a reverse proxy all
  browsers share one address; raise the limit to the global cap there.
- **Framing.** App pages cannot be framed by other sites.

A client must send complete request headers within 10 seconds of connecting (or, on a kept-alive
connection, of the previous response ending), or the connection is closed. This keeps slow or
silent clients from holding sockets (and file descriptors) open. Only the headers are timed:
request bodies, streaming video and event feeds run as long as they need to.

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
`/healthz`, `/api` and `/e` to `127.0.0.1:8080`. Without a server, `OUTPACE_DASH_MOCK=1 pnpm dev`
(or `pnpm preview`) answers `/api/engines`, `/healthz`, the start of a feed on `/api/events` (greeting, link states
and snapshots) and engine
routes under `/e/` with
synthetic engines, streams, broadcasts and operations data instead (`web/src/mock/`; the
`office` engine always fails, to show the error banner). To run the server against a real engine
outside a container, use `OUTPACE_DASH_ENGINE=http://127.0.0.1:6878` or `--config ./dash.toml`.

Layout smoke tests run in Playwright against the production build at 360px and 1280px wide
(no horizontal page scroll, phone 2x2 totals, More sheet):

```sh
cd web
pnpm exec playwright install chromium-headless-shell   # once
pnpm build && pnpm e2e
SCREENSHOTS=1 pnpm exec playwright test -g screenshots  # PNGs in web/test-results/screenshots
```

Contributor rules (branch names, identifier hygiene, performance) are in [AGENTS.md](AGENTS.md).

## Related projects

- [outpace-engine](https://github.com/outpace-stream/outpace-engine): the streaming engine this
  dashboard controls.
- [outpace-android](https://github.com/outpace-stream/outpace-android): the companion app for
  phones and Android TV.

## License

[AGPL-3.0-or-later](LICENSE), the same license as Outpace.

The container image also includes DB-IP's IP to Country Lite database, by
[DB-IP](https://db-ip.com), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), and
the web app bundles country flags from [flag-icons](https://github.com/lipis/flag-icons) (MIT).
