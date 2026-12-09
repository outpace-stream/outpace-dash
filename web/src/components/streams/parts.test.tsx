import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { BufferBar, StreamBuffer } from "@/components/streams/parts";
import { parseStatus } from "@/lib/streams";

describe("BufferBar", () => {
  it("shows a drained queue without a warning during healthy playback", () => {
    const { container } = render(<BufferBar ms={0} />);
    expect(container.querySelector("[data-low]")).toBeNull();
  });

  it("labels a low buffer in text, not by colour alone", () => {
    const { container } = render(<BufferBar ms={1_500} stalled />);
    expect(screen.getByText("low")).toBeInTheDocument();
    expect(container.querySelector("[data-low]")).not.toBeNull();
  });

  it("keeps a normal buffer neutral and unlabelled", () => {
    const { container } = render(<BufferBar ms={7_000} />);
    expect(screen.queryByText("low")).toBeNull();
    expect(container.querySelector("[data-low]")).toBeNull();
    expect(container.querySelector(".bg-muted-foreground")).not.toBeNull();
  });
});

describe("StreamBuffer", () => {
  it("shows startup progress even when the reported queue is empty", () => {
    const status = parseStatus(
      {
        phase: "playing",
        buffer_ms: 0,
        cushion: { startup: { phase: "collecting", reservoir_ms: 4000, target_ms: 30000 } },
      },
      0,
    );
    render(<StreamBuffer status={status} />);
    expect(screen.getByText(/Prebuffering 4.*s \/ 30.*s/)).toBeInTheDocument();
    expect(screen.queryByText("low")).toBeNull();
  });

  it("uses the legacy queue with a warning only when stalled", () => {
    const status = parseStatus({ phase: "playing", buffer_ms: 0 }, 0);
    const { rerender } = render(<StreamBuffer status={status} />);
    expect(screen.queryByText("low")).toBeNull();
    rerender(<StreamBuffer status={{ ...status, stalled: true }} />);
    expect(screen.getByText("low")).toBeInTheDocument();
  });
});
