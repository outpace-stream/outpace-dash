import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { readSidebarCollapsed, SIDEBAR_KEY, useSidebarCollapsed } from "@/lib/sidebar";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("useSidebarCollapsed", () => {
  it("starts expanded and remembers a collapse", () => {
    const { result } = renderHook(() => useSidebarCollapsed());
    expect(result.current[0]).toBe(false);
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
    expect(window.localStorage.getItem(SIDEBAR_KEY)).toBe("collapsed");
    expect(readSidebarCollapsed()).toBe(true);
    act(() => result.current[1](false));
    expect(window.localStorage.getItem(SIDEBAR_KEY)).toBeNull();
  });

  it("works when storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const { result } = renderHook(() => useSidebarCollapsed());
    expect(result.current[0]).toBe(false);
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
  });
});
