// Written before src/domain/runs.ts existed: these tests are the specification.
import {
  formatPace,
  goalProgress,
  isoWeek,
  paceSecPerKm,
  personalBests,
  streakDays,
  weeklyTotals,
  type Run,
} from "../../src/domain/runs";

const run = (startedAt: string, distanceKm: number, durationSec: number, id = startedAt): Run => ({
  id, startedAt, distanceKm, durationSec, version: 1, createdAt: startedAt,
});

describe("pace", () => {
  it("is seconds per kilometre", () => {
    expect(paceSecPerKm(run("2026-12-01T06:00:00+05:30", 5, 1500))).toBe(300);
  });

  it("formats as minutes:seconds per km, rounding to the second", () => {
    expect(formatPace(300)).toBe("5:00 /km");
    expect(formatPace(312.4)).toBe("5:12 /km");
    expect(formatPace(359.6)).toBe("6:00 /km");
  });
});

describe("isoWeek", () => {
  it("uses ISO weeks that start on Monday", () => {
    expect(isoWeek("2026-12-14T08:00:00+05:30", "Asia/Kolkata")).toBe("2026-W51"); // Monday
    expect(isoWeek("2026-12-13T08:00:00+05:30", "Asia/Kolkata")).toBe("2026-W50"); // Sunday
  });

  it("puts the first days of January in the last week of the previous year when ISO says so", () => {
    expect(isoWeek("2027-01-01T08:00:00+05:30", "Asia/Kolkata")).toBe("2026-W53");
    expect(isoWeek("2026-01-01T08:00:00+05:30", "Asia/Kolkata")).toBe("2026-W01");
  });

  it("decides the week in the runner's time zone, not UTC", () => {
    // 22:00 UTC on Sunday is already Monday 03:30 in India.
    expect(isoWeek("2026-12-13T22:00:00Z", "Asia/Kolkata")).toBe("2026-W51");
    expect(isoWeek("2026-12-13T22:00:00Z", "UTC")).toBe("2026-W50");
  });
});

describe("weeklyTotals", () => {
  const now = new Date("2026-12-16T12:00:00+05:30"); // Wednesday of 2026-W51

  it("returns the last N weeks oldest first, including weeks with no runs", () => {
    const weeks = weeklyTotals(
      [run("2026-12-15T06:00:00+05:30", 5, 1500), run("2026-12-14T06:00:00+05:30", 10, 3300),
       run("2026-12-02T06:00:00+05:30", 8, 2600)],
      "Asia/Kolkata", 3, now,
    );
    expect(weeks).toEqual([
      { week: "2026-W49", distanceKm: 8, durationSec: 2600, runs: 1 },
      { week: "2026-W50", distanceKm: 0, durationSec: 0, runs: 0 },
      { week: "2026-W51", distanceKm: 15, durationSec: 4800, runs: 2 },
    ]);
  });

  it("ignores runs outside the window and avoids floating-point drift", () => {
    const weeks = weeklyTotals(
      [run("2026-12-15T06:00:00+05:30", 0.1, 60, "a"), run("2026-12-15T07:00:00+05:30", 0.2, 60, "b"),
       run("2025-01-01T06:00:00+05:30", 42.2, 14000)],
      "Asia/Kolkata", 1, now,
    );
    expect(weeks).toEqual([{ week: "2026-W51", distanceKm: 0.3, durationSec: 120, runs: 2 }]);
  });
});

describe("personalBests", () => {
  it("finds the longest run and the fastest pace over 5 km and 10 km", () => {
    const pbs = personalBests([
      run("2026-11-01T06:00:00+05:30", 5, 1450),   // 4:50 /km
      run("2026-11-08T06:00:00+05:30", 10, 3000),  // 5:00 /km
      run("2026-11-15T06:00:00+05:30", 21.1, 7400),
      run("2026-11-20T06:00:00+05:30", 3, 780),    // 4:20 /km, too short for the 5 km best
    ]);
    expect(pbs.longestRun?.distanceKm).toBe(21.1);
    expect(pbs.fastest5k).toEqual({ runId: "2026-11-01T06:00:00+05:30", paceSecPerKm: 290, estimatedTimeSec: 1450 });
    expect(pbs.fastest10k).toEqual({ runId: "2026-11-08T06:00:00+05:30", paceSecPerKm: 300, estimatedTimeSec: 3000 });
  });

  it("has nothing to report for no runs", () => {
    expect(personalBests([])).toEqual({ longestRun: null, fastest5k: null, fastest10k: null });
  });
});

describe("streakDays", () => {
  const today = new Date("2026-12-16T20:00:00+05:30");

  it("counts consecutive days with a run, ending today", () => {
    const runs = ["2026-12-16T06:00:00+05:30", "2026-12-15T06:00:00+05:30", "2026-12-14T19:00:00+05:30",
                  "2026-12-12T06:00:00+05:30"].map((d) => run(d, 5, 1500));
    expect(streakDays(runs, "Asia/Kolkata", today)).toBe(3);
  });

  it("still counts a streak that ended yesterday, since today is not over", () => {
    const runs = ["2026-12-15T06:00:00+05:30", "2026-12-14T06:00:00+05:30"].map((d) => run(d, 5, 1500));
    expect(streakDays(runs, "Asia/Kolkata", today)).toBe(2);
  });

  it("is zero after a missed day, and two runs on one day count once", () => {
    expect(streakDays([run("2026-12-14T06:00:00+05:30", 5, 1500)], "Asia/Kolkata", today)).toBe(0);
    const twice = ["2026-12-16T06:00:00+05:30", "2026-12-16T18:00:00+05:30"].map((d) => run(d, 5, 1500, d));
    expect(streakDays(twice, "Asia/Kolkata", today)).toBe(1);
  });
});

describe("goalProgress", () => {
  it("reports progress towards a weekly distance goal, capped at 100%", () => {
    expect(goalProgress(20, 15)).toEqual({ goalKm: 20, doneKm: 15, remainingKm: 5, percent: 75 });
    expect(goalProgress(20, 26.5)).toEqual({ goalKm: 20, doneKm: 26.5, remainingKm: 0, percent: 100 });
  });

  it("has no progress without a goal", () => {
    expect(goalProgress(null, 15)).toBeNull();
  });
});
