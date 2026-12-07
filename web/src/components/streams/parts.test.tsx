import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { BufferBar } from "@/components/streams/parts";

describe("BufferBar", () => {
  it("labels a low buffer in text, not by colour alone", () => {
    const { container } = render(<BufferBar ms={1_500} />);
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
