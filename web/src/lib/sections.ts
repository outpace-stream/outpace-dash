import { Activity, Cast, Cpu, Network, PlayCircle, Radio, Settings, Tv, Waves } from "lucide-react";
import type * as React from "react";

/** Client routes. Never use the server's own prefixes (`/api`, `/e`, `/events`, `/healthz`). */
export type SectionPath =
  | "/streams"
  | "/play"
  | "/broadcasts"
  | "/support"
  | "/cast"
  | "/origin-hls"
  | "/network"
  | "/engine"
  | "/settings/engines";

export interface Section {
  path: SectionPath;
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
    path: "/streams",
    label: "Streams",
    icon: Activity,
    description: "Every stream on the selected engines, with peers, viewers and live stats.",
    phoneTab: true,
  },
  {
    path: "/play",
    label: "Play / Search",
    shortLabel: "Play",
    icon: PlayCircle,
    description: "Paste a content id, acestream:// link, magnet or infohash, or search by name.",
    phoneTab: true,
  },
  {
    path: "/broadcasts",
    label: "Broadcasts",
    shortLabel: "Broadcast",
    icon: Radio,
    description: "Create broadcasts, set pull sources and show RTMP and SRT ingest URLs.",
    phoneTab: true,
  },
  {
    path: "/support",
    label: "Support sources",
    icon: Waves,
    description: "List, start and stop support sources.",
  },
  {
    path: "/cast",
    label: "Cast devices",
    icon: Cast,
    description: "Renderers on the network: play, stop and status.",
  },
  {
    path: "/origin-hls",
    label: "Origin HLS",
    icon: Tv,
    description: "Origin HLS status and stop.",
  },
  {
    path: "/network",
    label: "Network & peers",
    icon: Network,
    description: "Network policy, NAT and port mapping, DHT health and listen ports.",
  },
  {
    path: "/engine",
    label: "Engine",
    icon: Cpu,
    description: "Version, uptime, memory, sessions and a read-only configuration summary.",
  },
  {
    path: "/settings/engines",
    label: "Settings · Engines",
    icon: Settings,
    description:
      "Engines come from the dashboard's config file and are listed here read-only with their status.",
  },
];
