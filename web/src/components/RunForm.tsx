import { useState, type FormEvent } from "react";

import { parseRunInput, type RunInput } from "../../../api/src/domain/validation";
import { ApiError, type Run } from "../api";
import { formatDuration, isoToLocalInput, localInputToIso, parseDuration } from "../time";

type Props = {
  editing?: Run | null;
  onSave: (input: RunInput, editing?: Run | null) => Promise<void>;
  onCancel?: () => void;
  now?: () => Date;
};

const FIELD_LABELS: Record<string, string> = {
  startedAt: "Start", distanceKm: "Distance", durationSec: "Time", effort: "Effort", notes: "Notes", pace: "Pace",
};

/** Validates with the same rules as the API (shared code), so most mistakes never leave the browser. */
export function RunForm({ editing, onSave, onCancel, now = () => new Date() }: Props) {
  const [startedAt, setStartedAt] = useState(editing ? isoToLocalInput(editing.startedAt) : isoToLocalInput(now().toISOString()));
  const [distance, setDistance] = useState(editing ? String(editing.distanceKm) : "");
  const [duration, setDuration] = useState(editing ? formatDuration(editing.durationSec) : "");
  const [effort, setEffort] = useState(editing?.effort ? String(editing.effort) : "");
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const durationSec = parseDuration(duration);
    const candidate = {
      startedAt: startedAt ? localInputToIso(startedAt) : "",
      distanceKm: distance === "" ? NaN : Number(distance),
      durationSec: durationSec ?? NaN,
      ...(effort ? { effort: Number(effort) } : {}),
      ...(notes.trim() ? { notes } : {}),
    };
    const parsed = parseRunInput(candidate, now());
    if (!parsed.ok) {
      setErrors(durationSec === null ? { ...parsed.errors, durationSec: "use minutes:seconds, e.g. 27:45 or 1:02:30" } : parsed.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await onSave(parsed.value, editing);
      if (!editing) {
        setDistance("");
        setDuration("");
        setEffort("");
        setNotes("");
      }
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields ?? { form: err.message });
      else setErrors({ form: "Could not reach the server. Your run was not saved; try again." });
    } finally {
      setSaving(false);
    }
  }

  const err = (field: string) =>
    errors[field] ? <span className="error" role="alert">{FIELD_LABELS[field] ?? field} {errors[field]}</span> : null;

  return (
    <form onSubmit={submit} aria-label={editing ? "Edit run" : "Log a run"} noValidate>
      <h2>{editing ? "Edit run" : "Log a run"}</h2>
      <label>Start<input type="datetime-local" value={startedAt} onChange={(e) => setStartedAt(e.target.value)} /></label>
      {err("startedAt")}
      <label>Distance (km)<input inputMode="decimal" value={distance} onChange={(e) => setDistance(e.target.value)} placeholder="5.0" /></label>
      {err("distanceKm")}
      <label>Time<input value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="27:45" /></label>
      {err("durationSec")}
      {err("pace")}
      <label>Effort (1-10)<input type="number" min={1} max={10} value={effort} onChange={(e) => setEffort(e.target.value)} /></label>
      {err("effort")}
      <label>Notes<input value={notes} maxLength={280} onChange={(e) => setNotes(e.target.value)} /></label>
      {err("notes")}
      {errors.form ? <p className="error" role="alert">{errors.form}</p> : null}
      <div className="actions">
        <button type="submit" disabled={saving}>{saving ? "Saving..." : editing ? "Save changes" : "Log run"}</button>
        {editing && onCancel ? <button type="button" onClick={onCancel}>Cancel</button> : null}
      </div>
    </form>
  );
}
