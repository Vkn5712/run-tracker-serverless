import { useState, type FormEvent } from "react";

export function GoalForm({ current, onSave }: { current: number | null; onSave: (km: number) => Promise<void> }) {
  const [value, setValue] = useState(current ? String(current) : "");
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    const km = Number(value);
    if (!Number.isFinite(km) || km < 1 || km > 500) {
      setError("Goal must be between 1 and 500 km");
      return;
    }
    setError("");
    await onSave(km);
  }
  return (
    <form onSubmit={submit} aria-label="Weekly goal" className="inline">
      <label>Weekly goal (km)<input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></label>
      <button type="submit">Set goal</button>
      {error ? <span className="error" role="alert">{error}</span> : null}
    </form>
  );
}
