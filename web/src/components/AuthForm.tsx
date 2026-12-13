import { useState, type FormEvent } from "react";

import { confirmSignUp, signIn, signUp, type CognitoConfig } from "../auth";

export function AuthForm({ config, onSignedIn }: { config: CognitoConfig; onSignedIn: () => void }) {
  const [mode, setMode] = useState<"in" | "up" | "confirm">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      if (mode === "up") {
        await signUp(config, email, password);
        setMode("confirm");
      } else if (mode === "confirm") {
        await confirmSignUp(config, email, code);
        await signIn(config, email, password);
        onSignedIn();
      } else {
        await signIn(config, email, password);
        onSignedIn();
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <form onSubmit={submit} aria-label="Sign in" className="auth">
      <h1>Run log</h1>
      <label>Email<input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      {mode !== "confirm" ? (
        <label>Password<input type="password" autoComplete={mode === "up" ? "new-password" : "current-password"}
                              value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      ) : (
        <label>Code from the email<input value={code} onChange={(e) => setCode(e.target.value)} /></label>
      )}
      {error ? <p className="error" role="alert">{error}</p> : null}
      <button type="submit">{mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Confirm"}</button>
      {mode === "in" ? <button type="button" onClick={() => setMode("up")}>New here? Create an account</button> : null}
    </form>
  );
}
