import {
  Activity,
  Cast,
  Cpu,
  Network,
  PlayCircle,
  Radio,
  Search,
  Settings,
  Tv,
  Waves,
} from "lucide-react";
import type * as React from "react";

/** Client routes. Never use the server's own prefixes (`/api`, `/e`, `/events`, `/healthz`). */
export type SectionPath =
  | "/overview"
  | "/play"
  | "/search"
  | "/broadcasts"
  | "/support"
  | "/cast"
  | "/origin-hls"
  | "/network"
  | "/engine"
  | "/settings/engines";

export type SectionGroup = "watch" | "broadcast" | "system";

/** Navigation groups, in display order. */
export const sectionGroups: { id: SectionGroup; label: string }[] = [
  { id: "watch", label: "Watch" },
  { id: "broadcast", label: "Broadcast & seed" },
  { id: "system", label: "System" },
];

/** A `GET /engine` feature flag that turns a section off, and how to turn it on. */
export interface SectionFeature {
  key: string;
  /** Shown on the disabled entry, after "Off on this engine". */
  hint: string;
}

export interface Section {
  path: SectionPath;
  group: SectionGroup;
  /** The section is disabled while the selected engine reports this feature off. */
  feature?: SectionFeature;
  label: string;
  /** Shorter label for the phone tab bar. */
  shortLabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
  /** Shown in the phone tab bar instead of the More sheet. */
  phoneTab?: boolean;
}

export const sections: Section[] = [
  {
    path: "/overview",
    group: "watch",
    label: "Overview",
    icon: Activity,
    description:
      "Traffic totals and everything active on the selected engine: played streams and broadcasts.",
    phoneTab: true,
  },
  {
    path: "/play",
    group: "watch",
    label: "Play",
    icon: PlayCircle,
    description: "Paste a content id, acestream:// link, magnet or infohash, or replay one.",
    phoneTab: true,
  },
  {
    path: "/search",
    group: "watch",
    feature: { key: "search", hint: "set OUTPACE_COMPAT_ACESTREAM_SERVICES=1" },
    label: "Search",
    icon: Search,
    description: "Find streams by name and play, start or open them.",
    phoneTab: true,
  },
  {
    path: "/broadcasts",
    group: "broadcast",
    feature: { key: "broadcasts", hint: "broadcasting is off" },
    label: "Broadcasts",
    shortLabel: "Broadcast",
    icon: Radio,
    description: "Create broadcasts, set pull sources and show RTMP and SRT ingest URLs.",
    phoneTab: true,
  },
  {
    path: "/support",
    group: "broadcast",
    feature: { key: "support_sources", hint: "set OUTPACE_SUPPORT_SOURCES to declare some" },
    label: "Support sources",
    icon: Waves,
    description: "List, start and stop support sources.",
  },
  {
    path: "/cast",
    group: "watch",
    feature: { key: "cast", hint: "set OUTPACE_ENABLE_CAST=1" },
    label: "Cast devices",
    icon: Cast,
    description: "Renderers on the network: play, stop and status.",
  },
  {
    path: "/origin-hls",
    group: "watch",
    feature: { key: "managed_hls", hint: "set OUTPACE_MANAGED_HLS=1" },
    label: "Origin HLS",
    icon: Tv,
    description: "Origin HLS status and stop.",
  },
  {
    path: "/network",
    group: "system",
    label: "Network & peers",
    icon: Network,
    description: "Network policy, NAT and port mapping, DHT health and listen ports.",
  },
  {
    path: "/engine",
    group: "system",
    label: "Engine",
    icon: Cpu,
    description: "Version, uptime, memory, sessions and a read-only configuration summary.",
  },
  {
    path: "/settings/engines",
    group: "system",
    label: "Settings · Engines",
    icon: Settings,
    description:
      "Engines come from the dashboard's config file and are listed here read-only with their status.",
  },
];
