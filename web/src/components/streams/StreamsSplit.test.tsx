import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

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
