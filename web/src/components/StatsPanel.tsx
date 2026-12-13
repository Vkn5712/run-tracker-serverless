import { formatPace } from "../../../api/src/domain/runs";
import type { Stats } from "../api";
import { formatDuration } from "../time";

export function StatsPanel({ stats }: { stats: Stats }) {
  const thisWeek = stats.weeks.at(-1);
  const pb = stats.personalBests;
  return (
    <section aria-label="Stats" className="stats">
      <div><span className="label">This week</span><strong>{thisWeek?.distanceKm ?? 0} km</strong>
        {stats.goal ? <span className="sub">{stats.goal.percent}% of {stats.goal.goalKm} km</span> : null}</div>
      <div><span className="label">Streak</span><strong>{stats.streakDays} day{stats.streakDays === 1 ? "" : "s"}</strong></div>
      <div><span className="label">Best 5K pace</span>
        <strong>{pb.fastest5k ? formatPace(pb.fastest5k.paceSecPerKm) : "-"}</strong>
        {pb.fastest5k ? <span className="sub">about {formatDuration(pb.fastest5k.estimatedTimeSec)}</span> : null}</div>
      <div><span className="label">Best 10K pace</span>
        <strong>{pb.fastest10k ? formatPace(pb.fastest10k.paceSecPerKm) : "-"}</strong></div>
      <div><span className="label">Longest run</span><strong>{pb.longestRun ? `${pb.longestRun.distanceKm} km` : "-"}</strong></div>
    </section>
  );
}
