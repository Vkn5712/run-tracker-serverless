import { z } from "zod";

export type RunInput = {
  startedAt: string;
  distanceKm: number;
  durationSec: number;
  effort?: number;
  notes?: string;
};

export type Parsed<T> = { ok: true; value: T } | { ok: false; errors: Record<string, string> };

// An offset is required: "06:00" alone would mean different instants on the server and the phone.
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const CLOCK_SKEW_MS = 5 * 60_000;
// Faster than 2:00 /km is beyond the world record pace; slower than 20:00 /km is a walk with stops.
// Outside these, the numbers were almost certainly mistyped (metres as km, minutes as seconds).
export const FASTEST_PACE = 120;
export const SLOWEST_PACE = 1200;

const schema = z.object({
  startedAt: z.string().regex(ISO_WITH_OFFSET, "must be an ISO date-time with a time zone, e.g. 2026-12-16T06:30:00+05:30")
    .refine((s) => !Number.isNaN(Date.parse(s)), "is not a real date"),
  distanceKm: z.number().finite().min(0.1, "must be at least 0.1 km").max(200, "must be at most 200 km"),
  durationSec: z.number().int("must be whole seconds").min(60, "must be at least a minute").max(172_800, "must be at most 48 hours"),
  effort: z.number().int("must be a whole number").min(1).max(10).optional(),
  notes: z.string().trim().max(280, "must be at most 280 characters").optional(),
});

export function parseRunInput(input: unknown, now: Date): Parsed<RunInput> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const errors: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const field = String(issue.path[0] ?? "body");
      errors[field] ??= issue.message;
    }
    return { ok: false, errors };
  }
  const value = result.data;
  const errors: Record<string, string> = {};
  if (Date.parse(value.startedAt) > now.getTime() + CLOCK_SKEW_MS) {
    errors.startedAt = "is in the future";
  }
  const pace = value.durationSec / value.distanceKm;
  if (pace < FASTEST_PACE) errors.pace = "is faster than 2:00 /km: check the distance and the time";
  else if (pace > SLOWEST_PACE) errors.pace = "is slower than 20:00 /km: check the distance and the time";
  if (Object.keys(errors).length) return { ok: false, errors };
  const out: RunInput = { startedAt: value.startedAt, distanceKm: value.distanceKm, durationSec: value.durationSec };
  if (value.effort !== undefined) out.effort = value.effort;
  if (value.notes !== undefined && value.notes !== "") out.notes = value.notes;
  return { ok: true, value: out };
}

export function parseGoal(input: unknown): Parsed<{ weeklyKm: number }> {
  const r = z.object({ weeklyKm: z.number().finite().min(1).max(500) }).safeParse(input);
  if (r.success) return { ok: true, value: r.data };
  return { ok: false, errors: { weeklyKm: r.error.issues[0]?.message ?? "invalid" } };
}
