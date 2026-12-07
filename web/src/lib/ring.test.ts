import { describe, expect, it } from "vitest";

import { Ring } from "@/lib/ring";

describe("Ring", () => {
  it("keeps the newest entries up to its capacity, oldest first", () => {
    const ring = new Ring<number>(3);
    expect(ring.toArray()).toEqual([]);
    expect(ring.last()).toBeUndefined();
    for (const value of [1, 2, 3, 4, 5]) ring.push(value);
    expect(ring.size).toBe(3);
    expect(ring.toArray()).toEqual([3, 4, 5]);
    expect(ring.first()).toBe(3);
    expect(ring.last()).toBe(5);
  });

  it("replaces the newest entry and drops old ones from the front", () => {
    const ring = new Ring<number>(4);
    ring.replaceLast(1);
    expect(ring.toArray()).toEqual([1]);
    for (const value of [2, 3, 4, 5]) ring.push(value);
    ring.replaceLast(50);
    expect(ring.toArray()).toEqual([2, 3, 4, 50]);
    ring.dropWhile((value) => value < 4);
    expect(ring.toArray()).toEqual([4, 50]);
    ring.push(6);
    expect(ring.toArray()).toEqual([4, 50, 6]);
    ring.dropWhile(() => true);
    expect(ring.size).toBe(0);
  });

  it("clears and rejects a capacity below one", () => {
    const ring = new Ring<string>(2);
    ring.push("a");
    ring.clear();
    expect(ring.toArray()).toEqual([]);
    expect(() => new Ring(0)).toThrow(RangeError);
  });
});
