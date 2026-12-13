import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

/** A minimal HTTP API (payload v2) event, signed in as `user`. */
export function event(routeKey: string, opts: {
  user?: string | null; body?: unknown; id?: string; query?: Record<string, string>; rawBody?: string;
} = {}): APIGatewayProxyEventV2WithJWTAuthorizer {
  const [method, path] = routeKey.split(" ");
  return {
    version: "2.0",
    routeKey,
    rawPath: path!.replace("{id}", opts.id ?? ""),
    rawQueryString: "",
    headers: {},
    queryStringParameters: opts.query,
    pathParameters: opts.id !== undefined ? { id: opts.id } : undefined,
    body: opts.rawBody ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    isBase64Encoded: false,
    requestContext: {
      requestId: "test-request",
      routeKey,
      http: { method: method!, path: path!, protocol: "HTTP/1.1", sourceIp: "127.0.0.1", userAgent: "jest" },
      authorizer: opts.user === null ? undefined : { jwt: { claims: { sub: opts.user ?? "runner-1" }, scopes: [] } },
    },
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

export const parse = (r: { body?: string }) => (r.body ? JSON.parse(r.body) : undefined);
