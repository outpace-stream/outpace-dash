import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ChartsTab, PANELS, PanelSummary, updateSource } from "@/components/streams/ChartsTab";
import type { StreamRow } from "@/lib/monitor";
import {
  type HistorySample,
  StreamHistory,
  StreamHistoryContext,
  sampleFromStatus,
} from "@/lib/stream-history";
import { parseStatus, parseStreamList } from "@/lib/streams";

const panel = (id: string) => {
  const found = PANELS.find((item) => item.id === id);
  if (!found) throw new Error(id);
  return found;
};

function sample(t: number, down: number, up: number | null): HistorySample {
  return { t, down, up, peers: 4, served: 1, buffer: 2_000, lag: 0, uploaded: null };
}

const [entry] = parseStreamList({ streams: [{ network: "ace", id: "demo" }] }, "home");
const row = {
  entry,
  engine: { id: "home", name: "Home" },
  status: parseStatus({ phase: "playing" }, 0),
  statusError: null,
  stale: false,
  live: true,
} as unknown as StreamRow;

describe("PanelSummary", () => {
  it("states each series' latest, min and max in the panel's unit", () => {
    render(
      <PanelSummary
        panel={panel("transfer")}
        samples={[
          sample(1, 2_000_000, 8_000),
          sample(2, 6_000_000, null),
          sample(3, 4_000_000, 16_000),
        ]}
      />,
    );
    const download = screen.getByText("Download").closest("[data-series]") as HTMLElement;
    expect(download).toHaveTextContent("4.0 Mb/s");
    expect(download).toHaveTextContent("min 2.0 Mb/s");
    expect(download).toHaveTextContent("max 6.0 Mb/s");
    const upload = screen.getByText("Upload").closest("[data-series]") as HTMLElement;
    expect(within(upload).getByText("16.0 Kb/s")).toBeInTheDocument();
  });

  it("shows a stream at the live edge as edge", () => {
    render(<PanelSummary panel={panel("lag")} samples={[sample(1, 1, 1)]} />);
    expect(screen.getByText("edge")).toBeInTheDocument();
  });
});

describe("ChartsTab", () => {
  it("waits for samples, then summarizes the selected stream's history only", () => {
    const history = new StreamHistory();
    const view = render(
      <StreamHistoryContext.Provider value={history}>
        <ChartsTab row={row} />
      </StreamHistoryContext.Provider>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Collecting samples");
    expect(screen.getByText(/live from the event feed/)).toBeInTheDocument();
    history.push("home/ace/other", sample(1_000, 1, 1));
    view.rerender(
      <StreamHistoryContext.Provider value={history}>
        <ChartsTab row={row} />
      </StreamHistoryContext.Provider>,
    );
    expect(document.querySelector("[data-samples]")).toHaveAttribute("data-samples", "0");
    history.push(entry?.key ?? "", sample(1_000, 1_000, 1));
    history.push(entry?.key ?? "", sample(2_000, 3_000, 1));
    view.rerender(
      <StreamHistoryContext.Provider value={history}>
        <ChartsTab row={row} />
      </StreamHistoryContext.Provider>,
    );
    expect(document.querySelector("[data-samples]")).toHaveAttribute("data-samples", "2");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Transfer",
      "Peers",
      "Buffer",
      "Behind live",
    ]);
  });
});

describe("updateSource", () => {
  const base = { live: false, stale: false, status: row.status, statusError: null };

  it("says whether samples are live, polled or paused", () => {
    expect(updateSource({ ...base, live: true })).toMatch(/live from the event feed/);
    expect(updateSource(base)).toBe("polled every two seconds");
    expect(updateSource({ ...base, stale: true })).toMatch(/^paused while the engine/);
    expect(updateSource({ ...base, statusError: new Error("x") })).toMatch(/^paused: the last/);
    expect(updateSource({ ...base, status: null })).toMatch(/ended/);
  });
});

it("charts startup, output queue and HLS retention separately", () => {
  const status = parseStatus(
    {
      buffer_ms: 9000,
      lag: { head_pieces: 4, head_ms: 3600 },
      cushion: {
        startup: { phase: "collecting", reservoir_ms: 9000, target_ms: 30000 },
        reassembler: { buffer_pieces_ms: 0 },
        hls: { retained_ms: 12000 },
      },
    },
    0,
  );
  expect(sampleFromStatus(status)).toMatchObject({
    buffer: 0,
    startupBuffer: 9000,
    hlsRetained: 12000,
    lag: 3600,
  });
  expect(sampleFromStatus(parseStatus({ buffer_ms: 9000 }, 0)).buffer).toBe(9000);
});
