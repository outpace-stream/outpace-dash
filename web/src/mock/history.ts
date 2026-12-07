/**
 * Synthetic play history for `GET /api/history`. Only the placeholder id appears here (see
 * identifier hygiene in AGENTS.md).
 */
import { PLACEHOLDER_ID } from "./play.ts";

export function mockHistory(now = Date.now()) {
  return {
    entries: [
      {
        engine: "home",
        network: "ace",
        id: `cid:${PLACEHOLDER_ID}`,
        name: "Synthetic Demo Channel",
        last_played: now - 4 * 60_000,
        plays: 3,
      },
      {
        engine: "home",
        network: "ace",
        id: `ih:${PLACEHOLDER_ID}`,
        name: null,
        last_played: now - 3 * 3_600_000,
        plays: 1,
      },
      {
        engine: "nas",
        network: "ace",
        id: `cid:${PLACEHOLDER_ID}`,
        name: "Synthetic Demo Channel 2 with a rather long name that has to be truncated",
        last_played: now - 2 * 86_400_000,
        plays: 7,
      },
    ],
  };
}
