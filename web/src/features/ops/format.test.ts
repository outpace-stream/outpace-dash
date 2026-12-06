import { describe, expect, it } from "vitest";

import { formatBytes, formatDuration, formatRelative, formatValue, humanizeKey } from "./format";

const NOW = 1_764_900_000_000;
const now = NOW / 1000;

describe("formatRelative", () => {
  it("renders past and future times", () => {
    expect(formatRelative(now - 180, NOW)).toBe("3 min ago");
    expect(formatRelative(now - 45, NOW)).toBe("45 s ago");
    expect(formatRelative(now - 7_200, NOW)).toBe("2 hr ago");
    expect(formatRelative(now - 3 * 86_400, NOW)).toBe("3 d ago");
    expect(formatRelative(now + 1_200, NOW)).toBe("in 20 min");
  });

  it("collapses the last few seconds and handles null", () => {
    expect(formatRelative(now - 2, NOW)).toBe("just now");
    expect(formatRelative(now + 4, NOW)).toBe("just now");
    expect(formatRelative(null, NOW)).toBe("never");
  });
});

describe("formatDuration", () => {
  it("picks compact units", () => {
    expect(formatDuration(45)).toBe("45 s");
    expect(formatDuration(720)).toBe("12 min");
    expect(formatDuration(3_600)).toBe("1 h");
    expect(formatDuration(3 * 3_600 + 5 * 60)).toBe("3 h 5 min");
    expect(formatDuration(2 * 86_400 + 4 * 3_600)).toBe("2 d 4 h");
    expect(formatDuration(null)).toBe("–");
  });
});

describe("formatBytes", () => {
  it("uses binary units", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1_572_864)).toBe("1.5 MiB");
    expect(formatBytes(134_217_728)).toBe("128.0 MiB");
    expect(formatBytes(null)).toBe("–");
  });
});

describe("formatValue and humanizeKey", () => {
  it("formats config scalars", () => {
    expect(formatValue(true)).toBe("yes");
    expect(formatValue(null)).toBe("not set");
    expect(formatValue(8)).toBe("8");
    expect(humanizeKey("max_inbound_peers")).toBe("Max inbound peers");
    expect(humanizeKey("audio_normalization.hls")).toBe("Audio normalization HLS");
    expect(humanizeKey("segment_duration_ms")).toBe("Segment duration ms");
    expect(humanizeKey("rtmp")).toBe("RTMP");
  });
});
