import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Brand } from "@/components/shell/Brand";

describe("Brand", () => {
  it("renders the Outpace logo mark as decoration", () => {
    render(<Brand />);
    const mark = screen.getByTestId("brand-mark");
    expect(mark.tagName).toBe("IMG");
    expect(mark).toHaveAttribute("aria-hidden", "true");
    expect(mark).toHaveAttribute("alt", "");
    expect(mark.getAttribute("src")).toMatch(/outpace-mark|^data:image\/svg\+xml/);
  });

  it("carries the accessible name in the wordmark", () => {
    const { container } = render(<Brand />);
    expect(container.textContent).toBe("Outpace Dashboard");
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
  });

  it("keeps the full accessible name when compact", () => {
    const { container } = render(<Brand compact />);
    expect(container.textContent).toBe("Outpace Dashboard");
  });
});
