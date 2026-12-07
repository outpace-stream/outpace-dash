import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { type DotState, StatusDot } from "@/components/shell/StatusDot";

describe("StatusDot", () => {
  it("gives every state a distinct shape and keeps the label", () => {
    const shapes = (["ok", "warn", "bad", "unknown"] as DotState[]).map((state) => {
      const { container, unmount } = render(<StatusDot state={state} label={`state ${state}`} />);
      expect(screen.getByText(`state ${state}`)).toHaveClass("sr-only");
      const className = container.querySelector(`[data-state="${state}"]`)?.className ?? "";
      unmount();
      return className.replace(/\b(bg|border|shadow)-(success|warning|destructive)\S*/g, "");
    });
    expect(new Set(shapes).size).toBe(4);
  });
});
