import {
  Activity,
  Cast,
  Cpu,
  ListVideo,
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
  | "/lists"
  | "/broadcasts"
  | "/support"
  | "/cast"
  | "/origin-hls"
  | "/engine"
  | "/settings";

export type SectionGroup = "watch" | "broadcast" | "system";

/** Navigation groups, in display order. */
export const sectionGroups: { id: SectionGroup; label: string }[] = [
  { id: "system", label: "System" },
  { id: "watch", label: "Watch" },
  { id: "broadcast", label: "Broadcast & seed" },
];

/** A `GET /engine` feature flag that turns a section off, and how to turn it on. */
export interface SectionFeature {
  key: string;
  /** A flag that lists what is on. It decides instead of `key` on engines that report it. */
  listKey?: string;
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

/** Every section, in navigation order: System, then Watch, then Broadcast & seed. */
export const sections: Section[] = [
  {
    path: "/overview",
    group: "system",
    label: "Overview",
    icon: Activity,
    description:
      "Traffic totals and everything active on the selected engine: played streams and broadcasts.",
    phoneTab: true,
  },
  {
    path: "/engine",
    group: "system",
    label: "Engine",
    icon: Cpu,
    description:
      "Health, sessions, network policy, listeners, NAT and port mapping, DHT, memory and features.",
  },
  {
    path: "/settings",
    group: "system",
    label: "Settings",
    icon: Settings,
    description:
      "The selected engine's properties, where each value comes from and when it applies, and the dashboard's engines.",
  },
  {
    path: "/play",
    group: "watch",
    label: "Play",
    icon: PlayCircle,
    description:
      "Paste a content id, acestream:// or tvbus:// link, magnet or infohash, or replay one.",
    phoneTab: true,
  },
  {
    path: "/search",
    group: "watch",
    feature: {
      key: "search",
      listKey: "search_sources",
      hint: "set OUTPACE_COMPAT_ACESTREAM_SERVICES=1",
    },
    label: "Search",
    icon: Search,
    description: "Find streams by name and play, start or open them.",
    phoneTab: true,
  },
  {
    path: "/lists",
    group: "watch",
    label: "Lists",
    icon: ListVideo,
    description: "Browse channels, manage subscriptions and export M3U playlists.",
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
];
