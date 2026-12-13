import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { createApi } from "./api";
import { App } from "./App";
import { currentToken, signOut, type CognitoConfig } from "./auth";
import { AuthForm } from "./components/AuthForm";
import "./styles.css";

type Config = { apiUrl: string; region?: string; userPoolClientId?: string };

/**
 * Deployed, the stack writes /config.json (API URL, Cognito client) next to the app. Locally
 * there is no config.json: the app talks to the dev server through Vite's /api proxy, unsigned.
 */
function Root() {
  const [config, setConfig] = useState<Config | null>(null);
  const [token, setToken] = useState(currentToken());

  useEffect(() => {
    fetch("/config.json")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((c: Config | null) => setConfig(c ?? { apiUrl: "/api" }));
  }, []);

  if (!config) return null;
  const cognito: CognitoConfig | null =
    config.userPoolClientId && config.region ? { region: config.region, userPoolClientId: config.userPoolClientId } : null;
  if (cognito && !token) return <AuthForm config={cognito} onSignedIn={() => setToken(currentToken())} />;
  const api = createApi({ baseUrl: config.apiUrl, token: () => (cognito ? currentToken() : null) });
  return <App api={api} onSignOut={cognito ? () => { signOut(); setToken(null); } : undefined} />;
}

createRoot(document.getElementById("root")!).render(<StrictMode><Root /></StrictMode>);
