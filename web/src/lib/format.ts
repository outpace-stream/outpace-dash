/** Display formatting. Every helper renders `null` as an en dash placeholder. */

export const NONE = "–";

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"];

function scaled(value: number, units: string[], base: number): string {
  let unit = 0;
  let v = value;
  while (Math.abs(v) >= base && unit < units.length - 1) {
    v /= base;
    unit++;
  }
  const digits = unit === 0 || v >= 100 ? 0 : 1;
  return `${v.toFixed(digits)} ${units[unit]}`;
}

/** Bytes, decimal units: `212 MB`. */
export function formatBytes(bytes: number | null): string {
  return bytes === null ? NONE : scaled(bytes, BYTE_UNITS, 1000);
}

/** Bytes per second: `2.9 MB/s`. */
export function formatRate(bytesPerSecond: number | null): string {
  return bytesPerSecond === null ? NONE : `${scaled(bytesPerSecond, BYTE_UNITS, 1000)}/s`;
}

/** Bits per second: `6.1 Mb/s`. */
export function formatBitrate(bitsPerSecond: number | null): string {
  return bitsPerSecond === null
    ? NONE
    : `${scaled(bitsPerSecond, ["b", "Kb", "Mb", "Gb"], 1000)}/s`;
}

/** Milliseconds as a short duration: `9.2s`, `1m 4s`, `2h 5m`. */
export function formatMs(ms: number | null): string {
  if (ms === null) return NONE;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  return formatSeconds(Math.round(ms / 1000));
}

/** Seconds as a short duration: `42s`, `17m 3s`, `3d 4h`. */
export function formatSeconds(seconds: number | null): string {
  if (seconds === null) return NONE;
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function formatCount(value: number | null): string {
  return value === null ? NONE : String(value);
}
