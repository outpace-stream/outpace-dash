/**
 * Synthetic `GET /properties?meta=true&layers=true` answers (engine runtime properties, design
 * section 4.2), served for the `home` mock engine. The registry rows mirror the engine's property
 * registry: path, env var, type, unit, apply class, effect or reload unit, default, default note,
 * doc and flags. Values are synthetic (documentation names and paths only). Never bundled.
 */

type Row = [
  path: string,
  env: string,
  type: string,
  unit: string | null,
  apply: "live" | "reload" | "restart",
  /** `effect` for live properties, the reload unit for reload ones. */
  detail: string | null,
  defaultValue: unknown,
  defaultNote: string | null,
  doc: string,
  extra?: { aliases?: string[]; values?: string[]; secret?: boolean; local_access?: boolean },
];

const REGISTRY: Row[] = [
  [
    "engine.data_dir",
    "OUTPACE_DATA_DIR",
    "path",
    null,
    "restart",
    null,
    null,
    "the platform data directory joined with `outpace`",
    "Directory for the identity seed, persisted broadcasts and other engine state.",
    { local_access: true },
  ],
  [
    "engine.max_sessions",
    "OUTPACE_MAX_SESSIONS",
    "uint",
    "sources",
    "live",
    "now",
    0,
    null,
    "Most provider sessions admitted at once; 0 is unlimited.",
  ],
  [
    "http.bind",
    "OUTPACE_BIND",
    "addr",
    null,
    "reload",
    "http",
    "127.0.0.1:6878",
    null,
    "Address the HTTP API listens on.",
  ],
  [
    "http.allowed_hosts",
    "OUTPACE_ALLOWED_HOSTS",
    "list<string>",
    null,
    "live",
    "now",
    [],
    null,
    "Extra Host names the HTTP API answers; `*` disables the check.",
  ],
  [
    "http.host_check",
    "OUTPACE_HOST_CHECK",
    "enum",
    null,
    "live",
    "now",
    "default",
    null,
    "`strict` stops trusting single-label and local-suffix Host names.",
    { values: ["default", "strict"] },
  ],
  [
    "http.media_cors_origins",
    "OUTPACE_MEDIA_CORS_ORIGINS",
    "list<origin>",
    null,
    "live",
    "now",
    [],
    null,
    "Browser origins allowed to read the native media routes cross-origin.",
  ],
  [
    "compat.enabled",
    "OUTPACE_ACE_COMPAT",
    "bool",
    null,
    "live",
    "now",
    true,
    null,
    "Serve the AceStream-compatible HTTP subset.",
    { aliases: ["OUTPACE_EXPERIMENTAL_ACE_COMPAT"] },
  ],
  [
    "compat.ts_startup_timeout_ms",
    "OUTPACE_ACE_TS_STARTUP_TIMEOUT_MS",
    "uint",
    "ms",
    "live",
    "new_requests",
    0,
    null,
    "First-media deadline for direct Ace live TS requests; 0 is off.",
  ],
  [
    "compat.search.enabled",
    "OUTPACE_COMPAT_ACESTREAM_SERVICES",
    "bool",
    null,
    "live",
    "now",
    false,
    null,
    "Native external search through the AceStream services.",
  ],
  [
    "identity.acestream.enabled",
    "OUTPACE_ACESTREAM_IDENTITY",
    "bool",
    null,
    "restart",
    null,
    false,
    null,
    "Present the engine as an AceStream engine.",
  ],
  [
    "identity.acestream.version",
    "OUTPACE_ACESTREAM_IDENTITY_VERSION",
    "string",
    null,
    "restart",
    null,
    "3.2.11",
    null,
    "AceStream engine version claimed by the identity.",
  ],
  [
    "identity.acestream.platform",
    "OUTPACE_ACESTREAM_IDENTITY_PLATFORM",
    "enum",
    null,
    "restart",
    null,
    null,
    "linux",
    "Platform claimed by the identity.",
    { values: ["linux"] },
  ],
  [
    "identity.acestream.device_id",
    "OUTPACE_ACESTREAM_IDENTITY_DEVICE_ID",
    "string",
    "40 hex",
    "restart",
    null,
    null,
    "random, saved in the data directory",
    "AceStream device id claimed by the identity.",
    { secret: true },
  ],
  [
    "identity.acestream.hardware_key",
    "OUTPACE_ACESTREAM_IDENTITY_HARDWARE_KEY",
    "string",
    "40 hex",
    "restart",
    null,
    null,
    "derived from this host",
    "Hardware key claimed by the identity.",
    { secret: true },
  ],
  [
    "identity.acestream.asn",
    "OUTPACE_ACESTREAM_IDENTITY_ASN",
    "string",
    null,
    "restart",
    null,
    null,
    "looked up",
    "Autonomous system number claimed by the identity.",
  ],
  [
    "identity.acestream.country",
    "OUTPACE_ACESTREAM_IDENTITY_COUNTRY",
    "string",
    null,
    "restart",
    null,
    null,
    "looked up",
    "Country code claimed by the identity.",
  ],
  [
    "identity.acestream.user_agent",
    "OUTPACE_ACESTREAM_IDENTITY_USER_AGENT",
    "string",
    null,
    "restart",
    null,
    null,
    "the engine's user agent",
    "HTTP user agent claimed by the identity.",
    { secret: true },
  ],
  [
    "stream.session_buffer",
    "OUTPACE_SESSION_BUFFER",
    "uint",
    "messages",
    "live",
    "new_sessions",
    256,
    null,
    "Depth of each session's fan-out channel.",
  ],
  [
    "stream.prefetch_pieces",
    "OUTPACE_PREFETCH_PIECES",
    "uint",
    "pieces",
    "live",
    "new_sessions",
    null,
    null,
    "Pieces behind the live edge to start at; unset derives it.",
  ],
  [
    "stream.prebuffer.duration_ms",
    "OUTPACE_PREBUFFER_MS",
    "uint",
    "ms",
    "live",
    "new_sessions",
    30000,
    null,
    "Media duration buffered before playback starts; 0 disables.",
  ],
  [
    "stream.prebuffer.max_bytes",
    "OUTPACE_PREBUFFER_BYTES",
    "uint",
    "bytes",
    "live",
    "new_sessions",
    134217728,
    null,
    "Byte ceiling of the startup buffer.",
  ],
  [
    "stream.prebuffer.timeout_ms",
    "OUTPACE_PREBUFFER_TIMEOUT_MS",
    "uint",
    "ms",
    "live",
    "new_sessions",
    15000,
    null,
    "Longest wait for the startup buffer to fill.",
  ],
  [
    "stream.recovery.request_timeout_ms",
    "OUTPACE_REQUEST_TIMEOUT_MS",
    "uint",
    "ms",
    "live",
    "new_sessions",
    1500,
    null,
    "Age at which an unanswered piece request is retried elsewhere.",
  ],
  [
    "stream.recovery.stale_upstream_timeout_ms",
    "OUTPACE_STALE_UPSTREAM_TIMEOUT_MS",
    "uint",
    "ms",
    "live",
    "new_sessions",
    12000,
    null,
    "Silence after which an upstream peer is replaced.",
  ],
  [
    "stream.recovery.request_check_interval_ms",
    "OUTPACE_REQUEST_CHECK_INTERVAL_MS",
    "uint",
    "ms",
    "live",
    "new_sessions",
    1000,
    null,
    "How often outstanding requests are checked for timeouts.",
  ],
  [
    "stream.recovery.max_active_upstreams",
    "OUTPACE_MAX_ACTIVE_UPSTREAMS",
    "uint",
    "peers",
    "live",
    "new_sessions",
    4,
    null,
    "Upstream peers a live session downloads from at once.",
  ],
  [
    "stream.recovery.max_parallel_connect",
    "OUTPACE_MAX_PARALLEL_CONNECT",
    "uint",
    "peers",
    "live",
    "new_sessions",
    12,
    null,
    "Peer connection attempts a live session runs in parallel.",
  ],
  [
    "stream.recovery.max_piece_advance",
    "OUTPACE_MAX_PIECE_ADVANCE",
    "uint",
    "pieces",
    "live",
    "new_sessions",
    256,
    null,
    "How far ahead of playback a live session requests pieces.",
  ],
  [
    "stream.recovery.max_reasm_pieces_ahead",
    "OUTPACE_MAX_REASM_PIECES_AHEAD",
    "uint",
    "pieces",
    "live",
    "new_sessions",
    512,
    null,
    "Pieces the reassembler holds ahead of the next one it needs.",
  ],
  [
    "stream.hls.segment_packets",
    "OUTPACE_HLS_SEGMENT_PACKETS",
    "uint",
    "188-byte packets",
    "live",
    "new_hls_packagers",
    65536,
    null,
    "Largest HLS segment, in TS packets.",
  ],
  [
    "stream.hls.window_segments",
    "OUTPACE_HLS_WINDOW_SEGMENTS",
    "uint",
    "segments",
    "live",
    "new_hls_packagers",
    8,
    null,
    "Segments kept in the live playlist.",
  ],
  [
    "stream.hls.segment_duration_ms",
    "OUTPACE_HLS_SEGMENT_DURATION_MS",
    "uint",
    "ms",
    "live",
    "new_hls_packagers",
    5000,
    null,
    "Target HLS segment duration.",
  ],
  [
    "stream.hls.startup_segments",
    "OUTPACE_HLS_STARTUP_SEGMENTS",
    "uint",
    "segments",
    "live",
    "new_hls_packagers",
    6,
    null,
    "Segments buffered before the first playlist is served.",
  ],
  [
    "stream.hls.startup_timeout_ms",
    "OUTPACE_HLS_STARTUP_TIMEOUT_MS",
    "uint",
    "ms",
    "live",
    "new_hls_packagers",
    45000,
    null,
    "Longest wait for the startup segments.",
  ],
  [
    "stream.hls.history.max_seconds",
    "OUTPACE_HISTORY_SECONDS",
    "uint",
    "s",
    "live",
    "new_hls_packagers",
    0,
    null,
    "Retained HLS history (timeshift) per source; 0 is off.",
  ],
  [
    "stream.hls.history.max_bytes",
    "OUTPACE_HISTORY_BYTES",
    "uint",
    "bytes",
    "live",
    "new_hls_packagers",
    134217728,
    null,
    "History byte budget per HLS source.",
  ],
  [
    "stream.hls.history.total_bytes",
    "OUTPACE_HISTORY_TOTAL_BYTES",
    "uint",
    "bytes",
    "live",
    "now",
    268435456,
    null,
    "History byte budget shared by every HLS source.",
  ],
  [
    "stream.audio.hls_normalize",
    "OUTPACE_HLS_AUDIO_NORMALIZE",
    "bool",
    null,
    "live",
    "new_sessions",
    false,
    null,
    "Convert HLS audio to the fixed AAC profile.",
  ],
  [
    "stream.audio.live_normalize",
    "OUTPACE_LIVE_AUDIO_NORMALIZE",
    "bool",
    null,
    "live",
    "new_sessions",
    false,
    null,
    "Convert shared live TS audio to the fixed AAC profile.",
  ],
  [
    "stream.audio.ffmpeg_path",
    "OUTPACE_FFMPEG_PATH",
    "path",
    null,
    "live",
    "new_sessions",
    "ffmpeg",
    null,
    "FFmpeg executable used for audio conversion.",
    { local_access: true },
  ],
  [
    "stream.origin_hls.managed",
    "OUTPACE_MANAGED_HLS",
    "bool",
    null,
    "live",
    "new_resolutions",
    false,
    null,
    "Serve origin HLS through a bounded local relay.",
  ],
  [
    "stream.origin_hls.as_ts",
    "OUTPACE_HLS_AS_TS",
    "bool",
    null,
    "live",
    "new_requests",
    false,
    null,
    "Serve origin HLS from `/ace/getstream` as one MPEG-TS body.",
  ],
  [
    "peer.listen",
    "OUTPACE_PEER_LISTEN",
    "addr",
    null,
    "reload",
    "peer",
    "0.0.0.0:8621",
    null,
    "Address the peer-protocol listener binds to.",
  ],
  [
    "peer.seeding.enabled",
    "OUTPACE_ENABLE_SEEDING",
    "bool",
    null,
    "live",
    "new_sessions",
    true,
    null,
    "Upload to peers over connections the engine opens.",
  ],
  [
    "peer.inbound.enabled",
    "OUTPACE_ENABLE_INBOUND",
    "bool",
    null,
    "reload",
    "peer",
    true,
    null,
    "Accept inbound peer connections and seed them.",
  ],
  [
    "peer.inbound.adopt",
    "OUTPACE_ADOPT_INBOUND",
    "bool",
    null,
    "live",
    "new_inbound_connections",
    false,
    null,
    "Offer inbound peers to the live pool as download sources.",
  ],
  [
    "peer.inbound.max_connections",
    "OUTPACE_MAX_INBOUND",
    "uint",
    "connections",
    "live",
    "now",
    64,
    null,
    "Most inbound peer connections retained; 0 acts as 1.",
  ],
  [
    "peer.inbound.max_per_stream",
    "OUTPACE_MAX_INBOUND_PER_STREAM",
    "uint",
    "connections",
    "live",
    "now",
    16,
    null,
    "Most inbound connections per stream; 0 disables the per-stream cap.",
  ],
  [
    "peer.inbound.max_unchoked",
    "OUTPACE_MAX_UNCHOKED",
    "uint",
    "peers",
    "live",
    "now",
    8,
    null,
    "Stable unchoked peers per served stream, plus one optimistic slot.",
  ],
  [
    "peer.port_mapping.enabled",
    "OUTPACE_ENABLE_PORT_MAPPING",
    "bool",
    null,
    "reload",
    "peer",
    false,
    null,
    "Map the peer port on the home gateway.",
  ],
  [
    "peer.port_mapping.backend",
    "OUTPACE_PORT_MAP_BACKEND",
    "enum",
    null,
    "reload",
    "peer",
    "auto",
    null,
    "Gateway protocol used for port mapping.",
    { values: ["auto", "upnp", "natpmp", "none"] },
  ],
  [
    "peer.port_mapping.external_port",
    "OUTPACE_PORT_MAP_EXTERNAL_PORT",
    "uint",
    "port",
    "reload",
    "peer",
    null,
    null,
    "External port requested on the gateway; unset uses the peer port.",
  ],
  [
    "store.seed.max_bytes",
    "OUTPACE_SEED_STORE_BYTES",
    "uint",
    "bytes",
    "live",
    "new_stores",
    134217728,
    null,
    "Byte ceiling of each shared reseed store.",
  ],
  [
    "store.seed.retention_secs",
    "OUTPACE_SEED_RETENTION_SECS",
    "uint",
    "s",
    "live",
    "new_stores",
    45,
    null,
    "Recent live data kept for reseeding; 0 keeps the byte bound only.",
  ],
  [
    "store.seed.ttl_secs",
    "OUTPACE_SEED_TTL_SECS",
    "uint",
    "s",
    "live",
    "now",
    300,
    null,
    "Idle time after which an ownerless seed entry is evicted; 0 disables the reaper.",
  ],
  [
    "store.cache.type",
    "OUTPACE_CACHE_TYPE",
    "enum",
    null,
    "restart",
    null,
    "memory",
    null,
    "Backend the seed store keeps piece data in.",
    { values: ["memory", "disk"] },
  ],
  [
    "store.cache.dir",
    "OUTPACE_CACHE_DIR",
    "path",
    null,
    "restart",
    null,
    null,
    "`cache` under the data directory",
    "Root of the disk cache; wiped at startup.",
    { local_access: true },
  ],
  [
    "store.vod_disk_reserve_bytes",
    "OUTPACE_VOD_DISK_RESERVE_BYTES",
    "uint",
    "bytes",
    "live",
    "new_vod_starts",
    268435456,
    null,
    "Free space a disk-mode VOD download leaves on the cache filesystem.",
  ],
  [
    "discovery.trackers",
    "OUTPACE_TRACKERS",
    "list<URL>",
    null,
    "live",
    "new_broadcast_identities_and_content_id_lookups",
    null,
    "the built-in public tracker",
    "Extra trackers to announce to and ask.",
  ],
  [
    "discovery.bootstrap_peers",
    "OUTPACE_ACE_PEERS",
    "list<IPv4 address>",
    null,
    "live",
    "new_sessions",
    [],
    null,
    "Peers every session dials first.",
  ],
  [
    "discovery.tracker_allow_non_global",
    "OUTPACE_TRACKER_ALLOW_NON_GLOBAL",
    "bool",
    null,
    "live",
    "now",
    false,
    null,
    "Allow trackers on non-global addresses (env: exact `1`).",
  ],
  [
    "discovery.transport_allow_non_global",
    "OUTPACE_ALLOW_NON_GLOBAL_TRANSPORT",
    "bool",
    null,
    "live",
    "now",
    false,
    null,
    "Allow transport-file fetches from non-global addresses (env: exact `1`).",
  ],
  [
    "discovery.bep9_content_id_fallback",
    "OUTPACE_BEP9_CONTENT_ID_FALLBACK",
    "bool",
    null,
    "live",
    "new_resolutions",
    false,
    null,
    "Allow the raw-transport-hash BEP-9 content-id fallback.",
  ],
  [
    "discovery.catalog_hosts",
    "OUTPACE_CATALOG_HOSTS",
    "list<host[:port]>",
    null,
    "live",
    "now",
    null,
    "the built-in hosts",
    "Ordered catalog endpoints for content-id lookups.",
  ],
  [
    "discovery.descriptor_fallback_entries",
    "OUTPACE_DESCRIPTOR_FALLBACK_ENTRIES",
    "uint",
    "descriptors",
    "live",
    "now",
    64,
    null,
    "Last-known-good descriptors kept for catalog outages; 0 disables.",
  ],
  [
    "discovery.resolvers",
    "OUTPACE_RESOLVERS",
    "list<resolver spec>",
    null,
    "live",
    "new_lookups",
    null,
    null,
    "Open resolvers asked for names.",
    { secret: true, local_access: true },
  ],
  [
    "discovery.resolver_attesters",
    "OUTPACE_RESOLVER_ATTESTERS",
    "list<64-hex ed25519 key>",
    null,
    "live",
    "new_lookups",
    [],
    null,
    "Trusted resolver attestation keys.",
  ],
  [
    "relay.bind",
    "OUTPACE_RESOLVER_BIND",
    "addr",
    null,
    "reload",
    "relay",
    null,
    null,
    "Address the resolver relay listens on; unset turns the relay off.",
  ],
  [
    "relay.tokens",
    "OUTPACE_RESOLVER_TOKENS",
    "list<string>",
    null,
    "reload",
    "relay",
    null,
    null,
    "Bearer tokens the relay accepts.",
    { secret: true },
  ],
  [
    "relay.tokens_file",
    "OUTPACE_RESOLVER_TOKENS_FILE",
    "path",
    null,
    "reload",
    "relay",
    null,
    null,
    "File of relay bearer tokens, one per line.",
    { local_access: true },
  ],
  [
    "relay.rate_per_minute",
    "OUTPACE_RESOLVER_RATE",
    "uint",
    "names per minute per token",
    "reload",
    "relay",
    120,
    null,
    "Names each token may resolve per minute.",
  ],
  [
    "relay.cache_entries",
    "OUTPACE_RESOLVER_CACHE_ENTRIES",
    "uint",
    "entries",
    "reload",
    "relay",
    1024,
    null,
    "Cached relay answers; 0 disables the cache.",
  ],
  [
    "relay.attestation_key_file",
    "OUTPACE_RESOLVER_ATTESTATION_KEY_FILE",
    "path",
    null,
    "reload",
    "relay",
    null,
    null,
    "File holding the relay's ed25519 attestation seed.",
    { local_access: true },
  ],
  [
    "broadcast.ingest.rtmp.bind",
    "OUTPACE_RTMP_BIND",
    "addr",
    null,
    "reload",
    "rtmp",
    "127.0.0.1:1935",
    null,
    "Address the RTMP ingest listener binds to.",
  ],
  [
    "broadcast.ingest.srt.bind",
    "OUTPACE_SRT_BIND",
    "addr",
    null,
    "reload",
    "srt",
    null,
    null,
    "Address the SRT ingest listener binds to; unset turns it off.",
  ],
  [
    "broadcast.ingest.srt.passphrase_file",
    "OUTPACE_SRT_PASSPHRASE_FILE",
    "path",
    null,
    "reload",
    "srt",
    null,
    null,
    "File holding the SRT passphrase.",
    { local_access: true },
  ],
  [
    "broadcast.ingest.srt.latency_ms",
    "OUTPACE_SRT_LATENCY_MS",
    "uint",
    "ms",
    "reload",
    "srt",
    120,
    null,
    "SRT receive latency.",
  ],
  [
    "broadcast.ingest.srt.max_connections",
    "OUTPACE_SRT_MAX_CONNECTIONS",
    "uint",
    "connections",
    "reload",
    "srt",
    4,
    null,
    "Concurrent SRT publishers.",
  ],
  [
    "broadcast.sources",
    "OUTPACE_BROADCAST_SOURCES",
    "map",
    null,
    "reload",
    "broadcast_sources",
    null,
    null,
    "Declared pull sources, by broadcast name.",
    { secret: true },
  ],
  [
    "broadcast.sources_allow_non_global",
    "OUTPACE_ALLOW_NON_GLOBAL_BROADCAST_SOURCE",
    "bool",
    null,
    "live",
    "new_source_attachments_and_reconnects",
    false,
    null,
    "Allow pull sources on non-global addresses (env: exact `1`).",
  ],
  [
    "broadcast.options",
    "OUTPACE_BROADCAST_OPTIONS",
    "map",
    null,
    "live",
    "new_identity_admissions",
    {},
    null,
    "Origination profiles, by broadcast name.",
  ],
  [
    "broadcast.catalog_register",
    "OUTPACE_BROADCAST_CATALOG_REGISTER",
    "bool",
    null,
    "live",
    "now",
    false,
    null,
    "Register public broadcasts with the AceStream catalog.",
  ],
  [
    "broadcast.key_names",
    "OUTPACE_BROADCAST_KEY_NAMES",
    "bool",
    null,
    "live",
    "new_identity_admissions",
    false,
    null,
    "Give every broadcast a self-certifying `key:` name.",
  ],
  [
    "support.sources",
    "OUTPACE_SUPPORT_SOURCES",
    "map",
    null,
    "reload",
    "support",
    null,
    null,
    "Autonomous support sources.",
    { secret: true },
  ],
  [
    "cast.enabled",
    "OUTPACE_ENABLE_CAST",
    "bool",
    null,
    "live",
    "now",
    false,
    null,
    "Serve the DLNA/UPnP casting routes.",
  ],
  [
    "tvbus.enabled",
    "OUTPACE_ENABLE_TVBUS",
    "bool",
    null,
    "restart",
    null,
    false,
    null,
    "Play public TVBus channels.",
  ],
  [
    "proxy.url",
    "OUTPACE_PROXY",
    "string",
    null,
    "restart",
    null,
    null,
    null,
    "Outbound SOCKS5 proxy URL.",
    { secret: true },
  ],
  [
    "proxy.mode",
    "OUTPACE_PROXY_MODE",
    "enum",
    null,
    "restart",
    null,
    "off",
    null,
    "When peer, tracker and catalog connections use the proxy.",
    { values: ["off", "on", "fallback"] },
  ],
  [
    "private.peers",
    "OUTPACE_PRIVATE_PEERS",
    "list<IPv4 address>",
    null,
    "restart",
    null,
    null,
    null,
    "Private peer mode: the only peers the engine contacts.",
  ],
  [
    "private.descriptors",
    "OUTPACE_PRIVATE_DESCRIPTORS",
    "map",
    null,
    "restart",
    null,
    null,
    null,
    "Private-mode descriptor files, by alias.",
    { local_access: true },
  ],
  [
    "diagnostics.metrics.enabled",
    "OUTPACE_METRICS",
    "bool",
    null,
    "live",
    "now",
    false,
    null,
    "Serve Prometheus metrics at `/metrics`.",
  ],
  [
    "diagnostics.seed_debug",
    "OUTPACE_SEED_DEBUG",
    "bool",
    null,
    "live",
    "new_seeding_sessions",
    false,
    null,
    "Log seeding sessions in detail (env: set with any value).",
  ],
];

type Layer = "image" | "file" | "env" | "cli" | "api";

interface Setting {
  layer: Layer;
  value: unknown;
  /** Line in the config or defaults file. */
  line?: number;
}

/** Values the derived defaults resolve to on the mock engine. */
const DERIVED: Record<string, unknown> = {
  "engine.data_dir": "/home/outpace/.local/share/outpace",
  "identity.acestream.platform": "linux",
  "identity.acestream.asn": null,
  "identity.acestream.country": null,
  "store.cache.dir": "/var/lib/outpace/cache",
  "discovery.trackers": ["udp://tracker.example:2710/announce"],
  "discovery.catalog_hosts": ["catalog.example:8081"],
};

/** Secret map keys the mock reports (names are public through other routes). */
const SECRET_KEYS: Record<string, string[]> = {
  "broadcast.sources": ["studio-a"],
  "support.sources": ["relay1", "relay2", "standby"],
};

/** What the `home` engine sets, lowest layer first. A secret's value is only "set". */
const HOME: Record<string, Setting[]> = {
  "engine.data_dir": [{ layer: "image", value: "/var/lib/outpace", line: 2 }],
  "engine.max_sessions": [{ layer: "env", value: 8 }],
  "http.bind": [{ layer: "image", value: "0.0.0.0:6878", line: 4 }],
  "http.allowed_hosts": [{ layer: "file", value: ["tv.example", "*.lan"], line: 3 }],
  "http.media_cors_origins": [
    { layer: "file", value: ["https://dashboard.example.com:8443"], line: 4 },
  ],
  "compat.search.enabled": [{ layer: "env", value: true }],
  "stream.prebuffer.duration_ms": [{ layer: "cli", value: 20_000 }],
  "stream.hls.window_segments": [
    { layer: "file", value: 10, line: 7 },
    { layer: "env", value: 12 },
  ],
  "stream.origin_hls.managed": [{ layer: "env", value: true }],
  "peer.listen": [{ layer: "file", value: "[::]:8621", line: 10 }],
  "peer.inbound.max_connections": [{ layer: "file", value: 128, line: 13 }],
  "peer.port_mapping.enabled": [{ layer: "file", value: true, line: 16 }],
  "store.seed.ttl_secs": [{ layer: "api", value: 600 }],
  "broadcast.ingest.rtmp.bind": [{ layer: "image", value: "0.0.0.0:1935", line: 5 }],
  "broadcast.ingest.srt.bind": [{ layer: "file", value: "0.0.0.0:9000", line: 19 }],
  "broadcast.ingest.srt.passphrase_file": [
    { layer: "file", value: "/run/secrets/srt-passphrase", line: 20 },
  ],
  "broadcast.sources": [{ layer: "file", value: true, line: 23 }],
  "broadcast.key_names": [{ layer: "file", value: true, line: 26 }],
  "support.sources": [{ layer: "file", value: true, line: 29 }],
  "cast.enabled": [{ layer: "env", value: true }],
  "tvbus.enabled": [{ layer: "env", value: true }],
  "proxy.url": [{ layer: "env", value: true }],
  "proxy.mode": [{ layer: "env", value: "fallback" }],
  "diagnostics.metrics.enabled": [{ layer: "env", value: true }],
};

function listType(type: string): { type: string; items?: string } {
  const list = /^list<(.+)>$/.exec(type);
  return list ? { type: "list", items: list[1] } : { type };
}

function source(layer: Layer | "default", env: string): string {
  return layer === "env" ? `env:${env}` : layer;
}

// ---------------------------------------------------------------------------------------------
// Writes: an in-memory API layer, so `PATCH /properties` and `POST /properties/save` work in
// the dev server. The properties in `NOW` apply at once; every other row is kept and reported
// pending until "restart", as the engine does today.

/**
 * The properties this engine version applies when `PATCH` returns (`meta.applies: "now"`),
 * exactly the engine's list (outpace-stream/outpace-engine#778). Every other one, whatever its
 * planned class, reports `applies: "restart"`.
 */
export const NOW = new Set([
  "engine.max_sessions",
  "http.allowed_hosts",
  "http.host_check",
  "http.media_cors_origins",
  "compat.enabled",
  "compat.ts_startup_timeout_ms",
  "compat.search.enabled",
  "cast.enabled",
  "diagnostics.metrics.enabled",
  "stream.origin_hls.managed",
  "stream.origin_hls.as_ts",
]);

interface ApiValue {
  value: unknown;
  saved: boolean;
}

const writes = { revision: 3, api: new Map<string, ApiValue>() };

/** Back to the state the page starts with (tests). */
export function resetMockProperties() {
  writes.revision = 3;
  writes.api.clear();
  writes.api.set("store.seed.ttl_secs", { value: 600, saved: false });
}
resetMockProperties();

const BY_PATH = new Map(REGISTRY.map((row) => [row[0], row]));

function entry(row: Row, given: Setting[]) {
  const [path, env, type, unit, apply, detail, defaultValue, defaultNote, doc, extra] = row;
  const secret = extra?.secret === true;
  const fallback = path in DERIVED ? DERIVED[path] : defaultValue;
  const written = writes.api.get(path);
  const settings: Setting[] = [
    ...given.filter((setting) => setting.layer !== "api"),
    ...(written ? [{ layer: "api" as const, value: secret ? true : written.value }] : []),
  ];
  const below = settings.filter((setting) => setting.layer !== "api").at(-1);
  const pendingChange =
    written && !NOW.has(path)
      ? {
          needs: "restart",
          apply,
          ...(apply === "live" ? { effect: detail } : {}),
          ...(apply === "reload" ? { unit: detail } : {}),
          ...(secret
            ? { effective: null, effective_set: below !== undefined }
            : { effective: below ? below.value : fallback }),
        }
      : null;
  const top = settings.at(-1);
  const keys = SECRET_KEYS[path];
  const redacted = (set: boolean) => ({
    value: null,
    set,
    ...(keys && set ? { keys } : {}),
  });
  const value = secret ? redacted(top !== undefined) : { value: top ? top.value : fallback };
  const layers = [
    { source: "default", ...(secret ? redacted(false) : { value: fallback }) },
    ...settings.map((setting) => ({
      source: source(setting.layer, env),
      ...(secret ? redacted(true) : { value: setting.value }),
      ...(setting.line ? { line: setting.line } : {}),
      ...(setting.layer === "api" ? { saved: written?.saved === true } : {}),
    })),
  ];
  return {
    ...value,
    source: source(top?.layer ?? "default", env),
    ...(top?.layer === "api" ? { saved: written?.saved === true } : {}),
    pending: pendingChange,
    layers,
    meta: {
      // The engine sends lists as `type: "list"` with the element type in `items`.
      ...listType(type),
      unit,
      default: defaultValue,
      ...(defaultNote ? { default_note: defaultNote } : {}),
      env,
      ...(extra?.aliases ? { aliases: extra.aliases } : {}),
      ...(extra?.values ? { values: extra.values } : {}),
      apply,
      ...(apply === "live" ? { effect: detail } : {}),
      ...(apply === "reload" ? { reload_unit: detail } : {}),
      applies: NOW.has(path) ? "now" : "restart",
      secret,
      local_access: extra?.local_access === true,
      api_writable: true,
      doc,
    },
  };
}

const CONFIG_PATH = "/var/lib/outpace/outpace.toml";

/** The `home` engine's full `GET /properties?meta=true&layers=true` body. */
export function mockProperties() {
  const restart = REGISTRY.filter((row) => !NOW.has(row[0]) && writes.api.has(row[0])).map(
    (row) => row[0],
  );
  return {
    revision: writes.revision,
    config_file: { path: CONFIG_PATH, exists: true, changed_on_disk: false },
    pending: { reload: [], restart },
    properties: Object.fromEntries(REGISTRY.map((row) => [row[0], entry(row, HOME[row[0]] ?? [])])),
  };
}

type Answer = { status: number; body: unknown };

const fail = (status: number, code: string, extra: Record<string, unknown> = {}): Answer => ({
  status,
  body: { error: { code, ...extra } },
});

/** What a value of `row`'s type must be, or null when it is one. */
function typeError(row: Row, value: unknown): string | null {
  const [, , type, , , , , , , extra] = row;
  if (type === "bool") return typeof value === "boolean" ? null : "expected true or false";
  if (type === "uint") {
    return Number.isInteger(value) && (value as number) >= 0
      ? null
      : "expected a non-negative integer";
  }
  if (type.startsWith("list")) {
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
      return "expected an array of strings";
    }
    return value.length === 0
      ? "expected a non-empty array (empty list; unset the property to use the next layer)"
      : null;
  }
  if (type === "map") {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? null
      : "expected a table";
  }
  if (typeof value !== "string") return "expected a string";
  if (type === "enum" && !extra?.values?.includes(value)) {
    return `expected one of ${extra?.values?.join(", ")}`;
  }
  return null;
}

/** `PATCH /properties` against the in-memory API layer (engine design section 4.3). */
function patch(text: string | undefined): Answer {
  let body: unknown;
  try {
    body = JSON.parse(text ?? "");
  } catch {
    return fail(400, "invalid_json");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return fail(400, "invalid_request");
  }
  const request = body as {
    set?: Record<string, unknown>;
    unset?: string[];
    if_revision?: number;
    dry_run?: boolean;
  };
  const set = Object.entries(request.set ?? {});
  const unset = request.unset ?? [];
  const unknown = [...set.map(([path]) => path), ...unset].filter((path) => !BY_PATH.has(path));
  if (unknown.length > 0) {
    return fail(404, "unknown_property", {
      errors: unknown.map((path) => ({ path, code: "unknown_property" })),
    });
  }
  const errors: unknown[] = [];
  for (const [path, value] of set) {
    const message = typeError(BY_PATH.get(path) as Row, value);
    if (message) errors.push({ path, code: "invalid_type", message });
  }
  // A rule broken by a value of the right type, as the engine's startup checks report it.
  const bind = set.find(([path]) => path === "http.bind")?.[1];
  if (typeof bind === "string" && !/:\d+$/.test(bind)) {
    errors.push({ path: "http.bind", code: "invalid_value", message: "expected host:port" });
  }
  if (errors.length > 0) return fail(422, "validation_failed", { errors });
  if (request.if_revision !== undefined && request.if_revision !== writes.revision) {
    return fail(409, "revision_conflict", { revision: writes.revision });
  }
  const applied: unknown[] = [];
  const pending: unknown[] = [];
  const unchanged: string[] = [];
  const report = (row: Row) => {
    const [path, , , , apply, detail] = row;
    if (NOW.has(path)) applied.push({ path, apply, effect: detail });
    else
      pending.push({
        path,
        needs: "restart",
        apply,
        ...(apply === "live" ? { effect: detail } : {}),
        ...(apply === "reload" ? { unit: detail } : {}),
      });
  };
  for (const [path, value] of set) {
    const row = BY_PATH.get(path) as Row;
    const current = writes.api.get(path);
    if (!row[9]?.secret && current && JSON.stringify(current.value) === JSON.stringify(value)) {
      unchanged.push(path);
      continue;
    }
    if (!request.dry_run) writes.api.set(path, { value, saved: false });
    report(row);
  }
  for (const path of unset) {
    if (!writes.api.has(path)) {
      unchanged.push(path);
      continue;
    }
    if (!request.dry_run) writes.api.delete(path);
    report(BY_PATH.get(path) as Row);
  }
  if (!request.dry_run && applied.length + pending.length > 0) writes.revision += 1;
  return {
    status: 200,
    body: {
      revision: writes.revision,
      applied,
      pending,
      unchanged,
      ...(request.dry_run ? { dry_run: true } : {}),
    },
  };
}

/** `POST /properties/save` (engine design sections 3.4 and 4.4), mode `overrides`. */
function save(): Answer {
  const written: string[] = [];
  const shadowed: Array<{ path: string; by: string }> = [];
  for (const row of REGISTRY) {
    const [path, env] = row;
    const layers = HOME[path] ?? [];
    const api = writes.api.get(path);
    if (!api && !layers.some((setting) => setting.layer === "file")) continue;
    written.push(path);
    if (api) api.saved = true;
    const over = layers.find((setting) => setting.layer === "env" || setting.layer === "cli");
    if (over) shadowed.push({ path, by: source(over.layer, env) });
  }
  return {
    status: 200,
    body: { path: CONFIG_PATH, written, removed: [], skipped: [], shadowed },
  };
}

/** Property writes on the `home` engine; `null` for anything else. */
export function mockPropertiesAnswer(
  method: string,
  engineId: string,
  route: string,
  body: string | undefined,
): Answer | null {
  if (engineId !== "home") return null;
  if (method === "PATCH" && route === "/properties") return patch(body);
  if (method === "POST" && route === "/properties/save") return save();
  return null;
}
