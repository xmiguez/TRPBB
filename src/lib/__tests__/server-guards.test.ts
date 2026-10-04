import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RateLimiter, SerialThrottle, TtlCache, clientKey } from "@/lib/server-guards";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("TtlCache", () => {
  it("expires entries and evicts the oldest when full", () => {
    const cache = new TtlCache<number>(1000, 2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("c")).toBe(3);
    vi.advanceTimersByTime(1500);
    expect(cache.get("c")).toBeUndefined();
  });
});

describe("RateLimiter", () => {
  it("blocks past the limit and recovers after the window", () => {
    const limiter = new RateLimiter(2, 1000);
    expect(limiter.allow("ip")).toBe(true);
    expect(limiter.allow("ip")).toBe(true);
    expect(limiter.allow("ip")).toBe(false);
    expect(limiter.allow("other")).toBe(true);
    vi.advanceTimersByTime(1100);
    expect(limiter.allow("ip")).toBe(true);
  });
});

describe("SerialThrottle", () => {
  it("spaces tasks by the minimum gap", async () => {
    const throttle = new SerialThrottle(1000);
    const starts: number[] = [];
    const task = async () => {
      starts.push(Date.now());
    };
    const done = Promise.all([throttle.run(task), throttle.run(task), throttle.run(task)]);
    await vi.advanceTimersByTimeAsync(3000);
    await done;
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(1000);
    expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(1000);
  });
});

describe("clientKey", () => {
  it("prefers the first forwarded address", () => {
    const request = new Request("http://x", { headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8" } });
    expect(clientKey(request)).toBe("1.2.3.4");
  });
});
