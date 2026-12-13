import { formatPace, paceSecPerKm } from "../../../api/src/domain/runs";
import type { Run } from "../api";
import { formatDuration } from "../time";

type Props = { runs: Run[]; onEdit: (run: Run) => void; onDelete: (run: Run) => void; onMore?: () => void };

const dateFmt = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function RunList({ runs, onEdit, onDelete, onMore }: Props) {
  if (runs.length === 0) return <p className="empty">No runs yet. Log your first one.</p>;
  return (
    <section aria-label="Runs">
      <h2>Runs</h2>
      <table>
        <thead>
          <tr><th>When</th><th>Distance</th><th>Time</th><th>Pace</th><th>Effort</th><th><span className="sr-only">Actions</span></th></tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id}>
              <td>{dateFmt.format(new Date(r.startedAt))}</td>
              <td>{r.distanceKm.toFixed(2)} km</td>
              <td>{formatDuration(r.durationSec)}</td>
              <td>{formatPace(paceSecPerKm(r))}</td>
              <td>{r.effort ?? ""}</td>
              <td>
                <button type="button" onClick={() => onEdit(r)} aria-label={`Edit run of ${r.distanceKm} km`}>Edit</button>
                <button type="button" onClick={() => onDelete(r)} aria-label={`Delete run of ${r.distanceKm} km`}>Delete</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {onMore ? <button type="button" onClick={onMore}>Load older runs</button> : null}
    </section>
  );
}
