// Written before src/domain/validation.ts existed.
import { parseGoal, parseRunInput } from "../../src/domain/validation";

const now = new Date("2026-12-16T12:00:00Z");
const valid = { startedAt: "2026-12-16T06:00:00+05:30", distanceKm: 5, durationSec: 1500 };

describe("parseRunInput", () => {
  it("accepts a normal run and normalises it", () => {
    const r = parseRunInput({ ...valid, effort: 6, notes: "  easy  " }, now);
    expect(r).toEqual({ ok: true, value: { ...valid, effort: 6, notes: "easy" } });
  });

  it.each([
    [{ distanceKm: 0 }, "distanceKm"],
    [{ distanceKm: 500 }, "distanceKm"],
    [{ durationSec: 30 }, "durationSec"],
    [{ effort: 11 }, "effort"],
    [{ effort: 2.5 }, "effort"],
    [{ notes: "x".repeat(281) }, "notes"],
    [{ startedAt: "yesterday" }, "startedAt"],
    [{ startedAt: "2026-12-16T06:00:00" }, "startedAt"],          // no time zone: ambiguous
  ])("rejects %o (field %s)", (change, field) => {
    const r = parseRunInput({ ...valid, ...change }, now);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors)).toContain(field);
  });

  it("rejects runs that start in the future (with 5 minutes of clock skew allowed)", () => {
    expect(parseRunInput({ ...valid, startedAt: "2026-12-16T12:04:00Z" }, now).ok).toBe(true);
    expect(parseRunInput({ ...valid, startedAt: "2026-12-16T12:10:00Z" }, now).ok).toBe(false);
  });

  it("catches impossible paces, usually metres typed as kilometres", () => {
    const r = parseRunInput({ ...valid, distanceKm: 5000 / 1000 * 100, durationSec: 1500 }, now);
    expect(r.ok).toBe(false);
    const fast = parseRunInput({ ...valid, distanceKm: 20, durationSec: 1200 }, now);  // 1:00 /km
    expect(fast.ok).toBe(false);
    if (!fast.ok) expect(fast.errors.pace).toMatch(/faster than/);
    const slow = parseRunInput({ ...valid, distanceKm: 1, durationSec: 1800 }, now);    // 30:00 /km
    expect(slow.ok).toBe(false);
  });

  it("reports every problem at once, not just the first", () => {
    const r = parseRunInput({ startedAt: "nope", distanceKm: -1, durationSec: "x" }, now);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["distanceKm", "durationSec", "startedAt"]);
  });
});

describe("parseGoal", () => {
  it("accepts 1 to 500 km a week", () => {
    expect(parseGoal({ weeklyKm: 25 })).toEqual({ ok: true, value: { weeklyKm: 25 } });
  });

  it.each([{ weeklyKm: 0 }, { weeklyKm: 501 }, { weeklyKm: "25" }, {}])("rejects %o", (input) => {
    const r = parseGoal(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toHaveProperty("weeklyKm");
  });
});
