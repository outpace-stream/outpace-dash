import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  readSplit,
  SPLIT_DEFAULT,
  SPLIT_KEY,
  StreamsSplit,
} from "@/components/streams/StreamsSplit";

function renderSplit() {
  render(<StreamsSplit table={<p>table</p>} detail={<p>detail</p>} />);
  return screen.getByRole("separator", { name: "Resize the streams table" });
}

describe("StreamsSplit", () => {
  afterEach(() => localStorage.clear());

  it("starts at the default and labels the table pane it controls", () => {
    const separator = renderSplit();
    expect(separator).toHaveAttribute("aria-valuenow", String(SPLIT_DEFAULT));
    expect(separator).toHaveAttribute("aria-orientation", "horizontal");
    const pane = screen.getByRole("region", { name: "Streams table" });
    expect(separator).toHaveAttribute("aria-controls", pane.id);
    expect(pane).toHaveAttribute("tabindex", "0");
  });

  it("steps from the value it reports, starting at the default", () => {
    const separator = renderSplit();
    fireEvent.keyDown(separator, { key: "ArrowDown" });
    expect(separator).toHaveAttribute("aria-valuenow", String(SPLIT_DEFAULT + 5));
    fireEvent.keyDown(separator, { key: "ArrowUp" });
    fireEvent.keyDown(separator, { key: "ArrowUp" });
    expect(separator).toHaveAttribute("aria-valuenow", String(SPLIT_DEFAULT - 5));
  });

  it("saves a drag once, when the pointer is released", () => {
    const separator = renderSplit();
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    const saved = {
      set: proto.setPointerCapture,
      has: proto.hasPointerCapture,
      release: proto.releasePointerCapture,
    };
    proto.setPointerCapture = vi.fn();
    proto.hasPointerCapture = vi.fn(() => true);
    proto.releasePointerCapture = vi.fn();
    const container = separator.parentElement as HTMLElement;
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 1000, 500));
    const write = vi.spyOn(Storage.prototype, "setItem");
    try {
      fireEvent.pointerDown(separator, { button: 0, pointerId: 1, clientY: 300 });
      fireEvent.pointerMove(separator, { pointerId: 1, clientY: 350 });
      fireEvent.pointerMove(separator, { pointerId: 1, clientY: 400 });
      expect(separator).toHaveAttribute("aria-valuenow", "60");
      expect(write).not.toHaveBeenCalled();
      fireEvent.pointerUp(separator, { pointerId: 1, clientY: 400 });
      expect(write).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem(SPLIT_KEY)).toBe("60");
    } finally {
      write.mockRestore();
      proto.setPointerCapture = saved.set;
      proto.hasPointerCapture = saved.has;
      proto.releasePointerCapture = saved.release;
    }
  });

  it("moves with the keyboard within bounds and remembers the size", () => {
    const separator = renderSplit();
    fireEvent.keyDown(separator, { key: "End" });
    expect(separator).toHaveAttribute("aria-valuenow", "70");
    fireEvent.keyDown(separator, { key: "ArrowDown" });
    expect(separator).toHaveAttribute("aria-valuenow", "70");
    fireEvent.keyDown(separator, { key: "ArrowUp" });
    expect(separator).toHaveAttribute("aria-valuenow", "65");
    expect(localStorage.getItem(SPLIT_KEY)).toBe("65");
    fireEvent.keyDown(separator, { key: "Home" });
    expect(separator).toHaveAttribute("aria-valuenow", "15");
  });

  it("ignores a saved size that is unreadable or out of range", () => {
    for (const saved of ["", "abc", "5", "95", "NaN"]) {
      localStorage.setItem(SPLIT_KEY, saved);
      expect(readSplit()).toBe(SPLIT_DEFAULT);
    }
    localStorage.setItem(SPLIT_KEY, "55");
    expect(readSplit()).toBe(55);
  });
});
