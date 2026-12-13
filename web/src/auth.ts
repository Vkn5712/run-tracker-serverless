/**
 * Cognito sign-in without an SDK: three JSON calls to the Cognito API. The ID token is kept in
 * sessionStorage (gone when the tab closes), not localStorage.
 */
export type CognitoConfig = { region: string; userPoolClientId: string };

async function cognito<T>(cfg: CognitoConfig, action: string, body: object): Promise<T> {
  const res = await fetch(`https://cognito-idp.${cfg.region}.amazonaws.com/`, {
    method: "POST",
    headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": `AWSCognitoIdentityProviderService.${action}` },
    body: JSON.stringify({ ClientId: cfg.userPoolClientId, ...body }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message ?? data.__type ?? "sign-in failed");
  return data as T;
}

const KEY = "run-log-id-token";

export async function signIn(cfg: CognitoConfig, email: string, password: string): Promise<void> {
  const r = await cognito<{ AuthenticationResult?: { IdToken: string } }>(cfg, "InitiateAuth", {
    AuthFlow: "USER_PASSWORD_AUTH", AuthParameters: { USERNAME: email, PASSWORD: password },
  });
  if (!r.AuthenticationResult) throw new Error("additional sign-in steps are not supported");
  sessionStorage.setItem(KEY, r.AuthenticationResult.IdToken);
}

export const signUp = (cfg: CognitoConfig, email: string, password: string) =>
  cognito(cfg, "SignUp", { Username: email, Password: password, UserAttributes: [{ Name: "email", Value: email }] });

export const confirmSignUp = (cfg: CognitoConfig, email: string, code: string) =>
  cognito(cfg, "ConfirmSignUp", { Username: email, ConfirmationCode: code });

export const currentToken = () => sessionStorage.getItem(KEY);
export const signOut = () => sessionStorage.removeItem(KEY);
