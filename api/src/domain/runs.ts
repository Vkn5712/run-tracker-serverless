/**
 * Running maths with no I/O: everything here is a pure function of its arguments (including "now"),
 * so it is tested exhaustively without a database or a clock.
 */

export type Run = {
  id: string;
  startedAt: string;      // ISO 8601 with an offset, e.g. 2026-12-16T06:00:00+05:30
  distanceKm: number;
  durationSec: number;
  effort?: number;        // 1-10, how hard it felt
  notes?: string;
  createdAt: string;
  version: number;        // optimistic locking: bumped on every update
};

export type WeekTotal = { week: string; distanceKm: number; durationSec: number; runs: number };
export type Best = { runId: string; paceSecPerKm: number; estimatedTimeSec: number };
export type PersonalBests = { longestRun: Run | null; fastest5k: Best | null; fastest10k: Best | null };
export type GoalProgress = { goalKm: number; doneKm: number; remainingKm: number; percent: number };

const DAY_MS = 86_400_000;

export function paceSecPerKm(run: Pick<Run, "distanceKm" | "durationSec">): number {
  return run.durationSec / run.distanceKm;
}

export function formatPace(secPerKm: number): string {
  const total = Math.round(secPerKm);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")} /km`;
}

/** Kilometres summed in whole metres, so 0.1 + 0.2 is 0.3 and not 0.30000000000000004. */
function sumKm(values: number[]): number {
  return values.reduce((m, km) => m + Math.round(km * 1000), 0) / 1000;
}

/** The calendar date (year, month, day) of an instant in a time zone. */
export function localDate(instant: string | Date, timeZone: string): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(typeof instant === "string" ? new Date(instant) : instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { y: get("year"), m: get("month"), d: get("day") };
}

/** ISO 8601 week of a calendar date: weeks start on Monday, week 1 holds the year's first Thursday. */
function isoWeekOf(y: number, m: number, d: number): string {
  const date = new Date(Date.UTC(y, m - 1, d));
  const weekday = (date.getUTCDay() + 6) % 7;            // Monday 0 ... Sunday 6
  date.setUTCDate(date.getUTCDate() - weekday + 3);      // the Thursday of this week decides the year
  const isoYear = date.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
  firstThursday.setUTCDate(firstThursday.getUTCDate() - ((firstThursday.getUTCDay() + 6) % 7) + 3);
  const week = 1 + Math.round((date.getTime() - firstThursday.getTime()) / (7 * DAY_MS));
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

export function isoWeek(instant: string | Date, timeZone: string): string {
  const { y, m, d } = localDate(instant, timeZone);
  return isoWeekOf(y, m, d);
}

/** Totals for the last `weeks` ISO weeks up to the one containing `now`, oldest first, empty weeks included. */
export function weeklyTotals(runs: Run[], timeZone: string, weeks: number, now: Date): WeekTotal[] {
  const today = localDate(now, timeZone);
  const keys: string[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const day = new Date(Date.UTC(today.y, today.m - 1, today.d) - i * 7 * DAY_MS);
    keys.push(isoWeekOf(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()));
  }
  const byWeek = new Map<string, Run[]>(keys.map((k) => [k, []]));
  for (const r of runs) {
    byWeek.get(isoWeek(r.startedAt, timeZone))?.push(r);
  }
  return keys.map((week) => {
    const rs = byWeek.get(week) ?? [];
    return {
      week,
      distanceKm: sumKm(rs.map((r) => r.distanceKm)),
      durationSec: rs.reduce((s, r) => s + r.durationSec, 0),
      runs: rs.length,
    };
  });
}

function fastestOver(runs: Run[], km: number): Best | null {
  let best: Best | null = null;
  for (const r of runs) {
    if (r.distanceKm < km) continue;
    const pace = paceSecPerKm(r);
    if (best === null || pace < best.paceSecPerKm) {
      best = { runId: r.id, paceSecPerKm: Math.round(pace * 10) / 10, estimatedTimeSec: Math.round(pace * km) };
    }
  }
  return best;
}

/** Longest run, and the fastest average pace among runs of at least 5 km and 10 km. */
export function personalBests(runs: Run[]): PersonalBests {
  let longestRun: Run | null = null;
  for (const r of runs) {
    if (longestRun === null || r.distanceKm > longestRun.distanceKm) longestRun = r;
  }
  return { longestRun, fastest5k: fastestOver(runs, 5), fastest10k: fastestOver(runs, 10) };
}

/** Consecutive days with at least one run, ending today, or yesterday if there is no run yet today. */
export function streakDays(runs: Run[], timeZone: string, now: Date): number {
  const key = ({ y, m, d }: { y: number; m: number; d: number }) => `${y}-${m}-${d}`;
  const days = new Set(runs.map((r) => key(localDate(r.startedAt, timeZone))));
  const today = localDate(now, timeZone);
  let cursor = Date.UTC(today.y, today.m - 1, today.d);
  const dayKey = (ms: number) => {
    const t = new Date(ms);
    return key({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() });
  };
  if (!days.has(dayKey(cursor))) cursor -= DAY_MS;
  let streak = 0;
  while (days.has(dayKey(cursor))) {
    streak++;
    cursor -= DAY_MS;
  }
  return streak;
}

export function goalProgress(goalKm: number | null, doneKm: number): GoalProgress | null {
  if (goalKm === null || goalKm <= 0) return null;
  return {
    goalKm,
    doneKm,
    remainingKm: Math.max(0, Math.round((goalKm - doneKm) * 1000) / 1000),
    percent: Math.min(100, Math.round((doneKm / goalKm) * 100)),
  };
}
