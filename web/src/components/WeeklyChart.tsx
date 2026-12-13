import type { WeekTotal } from "../../../api/src/domain/runs";

type Props = { weeks: WeekTotal[]; goalKm?: number | null };

const W = 480;
const H = 160;

/** Distance per week as SVG bars, with the weekly goal as a dashed line. No chart library. */
export function WeeklyChart({ weeks, goalKm }: Props) {
  const max = Math.max(1, goalKm ?? 0, ...weeks.map((w) => w.distanceKm)) * 1.1;
  const slot = W / Math.max(1, weeks.length);
  const y = (km: number) => H - (km / max) * H;
  const summary = weeks.map((w) => `${w.week}: ${w.distanceKm} km`).join(", ");
  return (
    <figure>
      <figcaption>Distance per week</figcaption>
      <svg viewBox={`0 0 ${W} ${H + 20}`} role="img" aria-label={`Weekly distance. ${summary}`}>
        {weeks.map((w, i) => (
          <g key={w.week} data-testid="week-bar">
            <rect x={i * slot + 6} y={y(w.distanceKm)} width={slot - 12} height={H - y(w.distanceKm)} rx={3}
                  className={goalKm && w.distanceKm >= goalKm ? "bar met" : "bar"}>
              <title>{`${w.week}: ${w.distanceKm} km in ${w.runs} run${w.runs === 1 ? "" : "s"}`}</title>
            </rect>
            <text x={i * slot + slot / 2} y={H + 14} textAnchor="middle" className="axis">{w.week.slice(-3)}</text>
          </g>
        ))}
        {goalKm ? <line data-testid="goal-line" x1={0} x2={W} y1={y(goalKm)} y2={y(goalKm)} className="goal" /> : null}
      </svg>
    </figure>
  );
}
