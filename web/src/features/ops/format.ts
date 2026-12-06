const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
  ["second", 1],
];

/**
 * "3 min ago" or "in 2 hr" from Unix seconds. `null` renders as `never` (nothing has happened
 * yet), and anything within five seconds of now as `just now`.
 */
export function formatRelative(unixSeconds: number | null, nowMs: number = Date.now()): string {
  if (unixSeconds === null) return "never";
  const delta = Math.round(unixSeconds - nowMs / 1000);
  if (Math.abs(delta) < 5) return "just now";
  const abs = Math.abs(delta);
  const [unit, size] = UNITS.find(([, seconds]) => abs >= seconds) ?? ["second", 1];
  const value = Math.floor(abs / size);
  const short: Record<string, string> = { day: "d", hour: "hr", minute: "min", second: "s" };
  const label = `${value} ${short[unit]}`;
  return delta < 0 ? `${label} ago` : `in ${label}`;
}

/** Absolute local time for a tooltip next to a relative one. */
export function formatAbsolute(unixSeconds: number | null): string | undefined {
  return unixSeconds === null ? undefined : new Date(unixSeconds * 1000).toLocaleString();
}

/** Compact duration: `45 s`, `12 min`, `3 h 5 min`, `2 d 4 h`. */
export function formatDuration(seconds: number | null): string {
  if (seconds === null) return "–";
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} s`;
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} d ${hours % 24} h` : `${days} d`;
}

const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB"];

/** Binary byte sizes with one decimal above 1 KiB: `512 B`, `1.5 MiB`. */
export function formatBytes(bytes: number | null): string {
  if (bytes === null) return "–";
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return unit === 0 ? `${value} ${BYTE_UNITS[0]}` : `${value.toFixed(1)} ${BYTE_UNITS[unit]}`;
}

/** Plain value for read-only config tables. */
export function formatValue(value: string | number | boolean | null): string {
  if (value === null) return "not set";
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
}

const ACRONYMS = new Set(["http", "rtmp", "srt", "hls", "ts", "dht", "vod"]);

/** `snake_case` keys as words: `max_inbound_peers` becomes `Max inbound peers`. */
export function humanizeKey(key: string): string {
  const words = key
    .split(/[._]/)
    .filter(Boolean)
    .map((word) => (ACRONYMS.has(word) ? word.toUpperCase() : word))
    .join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
