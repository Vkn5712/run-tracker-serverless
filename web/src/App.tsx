import { useCallback, useEffect, useState } from "react";

import { ApiError, type Api, type Run, type RunInput, type Stats } from "./api";
import { GoalForm } from "./components/GoalForm";
import { RunForm } from "./components/RunForm";
import { RunList } from "./components/RunList";
import { StatsPanel } from "./components/StatsPanel";
import { WeeklyChart } from "./components/WeeklyChart";

type Props = {
  api: Api;
  timeZone?: string;
  confirm?: (message: string) => boolean;
  onSignOut?: () => void;
  now?: () => Date;
};

export function App({
  api, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone, confirm = window.confirm, onSignOut, now = () => new Date(),
}: Props) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [cursor, setCursor] = useState<string | undefined>();
  const [stats, setStats] = useState<Stats | null>(null);
  const [editing, setEditing] = useState<Run | null>(null);
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");

  const refresh = useCallback(async () => {
    try {
      const [page, s] = await Promise.all([api.listRuns(), api.stats(timeZone)]);
      setRuns(page.runs);
      setCursor(page.cursor);
      setStats(s);
      setLoadError("");
    } catch (e) {
      setLoadError(e instanceof ApiError && e.status === 401 ? "Your session expired. Sign in again." : "Could not load your runs.");
    }
  }, [api, timeZone]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function save(input: RunInput, run?: Run | null) {
    setNotice("");
    try {
      if (run) {
        await api.updateRun(run.id, input, run.version);
        setEditing(null);
        setNotice("Run updated.");
      } else {
        await api.createRun(input);
        setNotice("Run logged.");
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // Someone (another tab, another device) changed it since we loaded it: show theirs.
        setEditing(null);
        setNotice("This run was changed somewhere else, so your edit was not saved. The latest version is shown.");
        await refresh();
        return;
      }
      throw e;
    }
    await refresh();
  }

  async function remove(run: Run) {
    if (!confirm(`Delete the ${run.distanceKm} km run?`)) return;
    try {
      await api.deleteRun(run.id);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e;   // already gone is fine
    }
    setNotice("Run deleted.");
    await refresh();
  }

  async function more() {
    if (!cursor) return;
    const page = await api.listRuns(cursor);
    setRuns((r) => [...r, ...page.runs]);
    setCursor(page.cursor);
  }

  async function setGoal(km: number) {
    await api.setGoal(km);
    await refresh();
  }

  return (
    <main>
      <header>
        <h1>Run log</h1>
        {onSignOut ? <button type="button" onClick={onSignOut}>Sign out</button> : null}
      </header>
      {loadError ? <p className="error" role="alert">{loadError}</p> : null}
      {notice ? <p className="notice" role="status">{notice}</p> : null}
      {stats ? <StatsPanel stats={stats} /> : null}
      {stats ? <WeeklyChart weeks={stats.weeks} goalKm={stats.goal?.goalKm ?? null} /> : null}
      <div className="columns">
        <RunForm key={editing?.id ?? "new"} editing={editing} onSave={save} onCancel={() => setEditing(null)} now={now} />
        {/* keyed by the goal so the field shows it once stats arrive (initial state is read only once) */}
        <GoalForm key={stats?.goal?.goalKm ?? "none"} current={stats?.goal?.goalKm ?? null} onSave={setGoal} />
      </div>
      <RunList runs={runs} onEdit={setEditing} onDelete={(r) => void remove(r)} onMore={cursor ? () => void more() : undefined} />
    </main>
  );
}
