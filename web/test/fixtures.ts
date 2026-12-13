import type { Api, Run, Stats } from "../src/api";

export const run = (over: Partial<Run> = {}): Run => ({
  id: "r1", startedAt: "2026-12-15T06:30:00+05:30", distanceKm: 5, durationSec: 1500, version: 1,
  createdAt: "2026-12-15T01:30:00Z", ...over,
});

export const stats = (over: Partial<Stats> = {}): Stats => ({
  timeZone: "Asia/Kolkata",
  weeks: [
    { week: "2026-W49", distanceKm: 12, durationSec: 4000, runs: 2 },
    { week: "2026-W50", distanceKm: 0, durationSec: 0, runs: 0 },
    { week: "2026-W51", distanceKm: 15, durationSec: 4800, runs: 2 },
  ],
  personalBests: {
    longestRun: run({ distanceKm: 21.1 }),
    fastest5k: { runId: "r1", paceSecPerKm: 290, estimatedTimeSec: 1450 },
    fastest10k: null,
  },
  streakDays: 3,
  goal: { goalKm: 20, doneKm: 15, remainingKm: 5, percent: 75 },
  totalRuns: 4,
  ...over,
});

export function fakeApi(over: Partial<Api> = {}): jest.Mocked<Api> {
  return {
    listRuns: jest.fn().mockResolvedValue({ runs: [run()] }),
    stats: jest.fn().mockResolvedValue(stats()),
    createRun: jest.fn().mockResolvedValue(run()),
    updateRun: jest.fn().mockResolvedValue(run({ version: 2 })),
    deleteRun: jest.fn().mockResolvedValue(undefined),
    setGoal: jest.fn().mockResolvedValue({ weeklyKm: 25 }),
    ...over,
  } as jest.Mocked<Api>;
}
