import type { PersonalBests, Run, WeekTotal, GoalProgress } from "../../api/src/domain/runs";
import type { RunInput } from "../../api/src/domain/validation";

export type { Run, RunInput };
export type Stats = {
  timeZone: string;
  weeks: WeekTotal[];
  personalBests: PersonalBests;
  streakDays: number;
  goal: GoalProgress | null;
  totalRuns: number;
};

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly fields?: Record<string, string>) {
    super(message);
  }
}

export type ApiOptions = { baseUrl: string; token: () => string | null };

const newId = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function createApi({ baseUrl, token }: ApiOptions) {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    const t = token();
    if (t) headers.authorization = `Bearer ${t}`;
    const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    const data = text ? JSON.parse(text) : undefined;
    if (!res.ok) throw new ApiError(res.status, data?.error ?? res.statusText, data?.fields);
    return data as T;
  }

  return {
    listRuns: (cursor?: string) =>
      call<{ runs: Run[]; cursor?: string }>("GET", `/runs?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`),
    stats: (timeZone: string) => call<Stats>("GET", `/stats?weeks=8&tz=${encodeURIComponent(timeZone)}`),
    /** The id is made here, so retrying after a dropped connection cannot create the run twice. */
    async createRun(input: RunInput): Promise<Run> {
      const body = { ...input, id: newId() };
      try {
        return await call<Run>("POST", "/runs", body);
      } catch (e) {
        if (e instanceof ApiError) throw e;      // the server answered: do not retry
        return call<Run>("POST", "/runs", body); // network error: same id, safe to send again
      }
    },
    updateRun: (id: string, input: RunInput, version: number) =>
      call<Run>("PUT", `/runs/${encodeURIComponent(id)}`, { ...input, version }),
    deleteRun: (id: string) => call<void>("DELETE", `/runs/${encodeURIComponent(id)}`),
    setGoal: (weeklyKm: number) => call<{ weeklyKm: number }>("PUT", "/goal", { weeklyKm }),
  };
}

export type Api = ReturnType<typeof createApi>;
