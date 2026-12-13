/**
 * Lambda handlers behind an API Gateway HTTP API. Two functions with different permissions:
 * `read` (GET routes, read-only access to the table) and `write` (everything that changes data).
 */
import { randomUUID } from "node:crypto";

import type { APIGatewayProxyEventV2, APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from "aws-lambda";

import { goalProgress, personalBests, streakDays, weeklyTotals } from "./domain/runs";
import { parseGoal, parseRunInput } from "./domain/validation";
import { documentClient, HttpError, RunStore } from "./store";

type Event = APIGatewayProxyEventV2 | APIGatewayProxyEventV2WithJWTAuthorizer;
type Result = APIGatewayProxyStructuredResultV2;
export type Deps = { store: RunStore; now: () => Date };

const MAX_BODY_BYTES = 10_000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

const json = (statusCode: number, body?: unknown): Result => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: body === undefined ? "" : JSON.stringify(body),
});

/** The caller's id from the Cognito JWT. In local development (DEV_AUTH=1) an x-dev-user header stands in. */
function userId(event: Event): string {
  const sub = (event as APIGatewayProxyEventV2WithJWTAuthorizer).requestContext?.authorizer?.jwt?.claims?.sub;
  if (typeof sub === "string" && sub) return sub;
  if (process.env.DEV_AUTH === "1") return event.headers?.["x-dev-user"] || "dev-user";
  throw new HttpError(401, "not signed in");
}

function body(event: Event): unknown {
  if (!event.body) throw new HttpError(400, "request body is required");
  const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) throw new HttpError(413, "request body is too large");
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, "request body is not valid JSON");
  }
}

function runId(event: Event): string {
  const id = event.pathParameters?.id ?? "";
  if (!ID.test(id)) throw new HttpError(400, "invalid run id");
  return id;
}

function timeZone(event: Event): string {
  const tz = event.queryStringParameters?.tz ?? "Asia/Kolkata";
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz;
  } catch {
    throw new HttpError(400, `unknown time zone ${tz}`);
  }
}

function intParam(event: Event, name: string, fallback: number, min: number, max: number): number {
  const raw = event.queryStringParameters?.[name];
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${name} must be an integer from ${min} to ${max}`);
  return n;
}

async function handle(event: Event, routes: Record<string, (e: Event, user: string) => Promise<Result>>): Promise<Result> {
  const started = Date.now();
  let result: Result;
  try {
    const route = routes[event.routeKey];
    if (!route) throw new HttpError(404, `no route ${event.routeKey}`);
    result = await route(event, userId(event));
  } catch (e) {
    if (e instanceof HttpError) {
      result = json(e.status, { error: e.message, ...(e.details ? { fields: e.details } : {}) });
    } else {
      console.error(JSON.stringify({ level: "error", requestId: event.requestContext?.requestId, error: String(e) }));
      result = json(500, { error: "internal error" });
    }
  }
  console.log(JSON.stringify({
    level: "info", requestId: event.requestContext?.requestId, route: event.routeKey,
    status: result.statusCode, ms: Date.now() - started,
  }));
  return result;
}

export function readRoutes({ store, now }: Deps) {
  return {
    "GET /runs": async (e: Event, user: string) => {
      const page = await store.list(user, intParam(e, "limit", 20, 1, 100), e.queryStringParameters?.cursor);
      return json(200, page);
    },
    "GET /runs/{id}": async (e: Event, user: string) => {
      const run = await store.get(user, runId(e));
      return run ? json(200, run) : json(404, { error: "no such run" });
    },
    "GET /stats": async (e: Event, user: string) => {
      const tz = timeZone(e);
      const weeks = intParam(e, "weeks", 8, 1, 52);
      const at = now();
      // Personal bests need every run; fine at personal scale. At large scale these would be
      // kept up to date from a DynamoDB stream instead of recomputed per request.
      const [runs, goal] = await Promise.all([store.all(user), store.getGoal(user)]);
      const totals = weeklyTotals(runs, tz, weeks, at);
      return json(200, {
        timeZone: tz,
        weeks: totals,
        personalBests: personalBests(runs),
        streakDays: streakDays(runs, tz, at),
        goal: goalProgress(goal, totals.at(-1)?.distanceKm ?? 0),
        totalRuns: runs.length,
      });
    },
  };
}

export function writeRoutes({ store, now }: Deps) {
  return {
    "POST /runs": async (e: Event, user: string) => {
      const payload = body(e) as Record<string, unknown>;
      const id = payload && typeof payload === "object" && "id" in payload ? String(payload.id) : randomUUID();
      if (!ID.test(id)) throw new HttpError(400, "invalid run id");
      const parsed = parseRunInput({ ...payload, id: undefined }, now());
      if (!parsed.ok) throw new HttpError(400, "invalid run", parsed.errors);
      const { run, created } = await store.create(user, id, parsed.value, now());
      return json(created ? 201 : 200, run);
    },
    "PUT /runs/{id}": async (e: Event, user: string) => {
      const payload = body(e) as Record<string, unknown>;
      const version = payload?.version;
      if (!Number.isInteger(version)) throw new HttpError(400, "version is required: send the version you last read");
      const parsed = parseRunInput({ ...payload, version: undefined }, now());
      if (!parsed.ok) throw new HttpError(400, "invalid run", parsed.errors);
      return json(200, await store.update(user, runId(e), parsed.value, version as number));
    },
    "DELETE /runs/{id}": async (e: Event, user: string) => {
      await store.remove(user, runId(e));
      return json(204);
    },
    "PUT /goal": async (e: Event, user: string) => {
      const parsed = parseGoal(body(e));
      if (!parsed.ok) throw new HttpError(400, "invalid goal", parsed.errors);
      await store.putGoal(user, parsed.value.weeklyKm);
      return json(200, parsed.value);
    },
  };
}

export function makeHandler(routes: Record<string, (e: Event, user: string) => Promise<Result>>) {
  return (event: Event) => handle(event, routes);
}

let deps: Deps | undefined;
const defaultDeps = (): Deps =>
  (deps ??= { store: new RunStore(documentClient(), process.env.TABLE_NAME ?? "runs"), now: () => new Date() });

export const read = (event: Event) => makeHandler(readRoutes(defaultDeps()))(event);
export const write = (event: Event) => makeHandler(writeRoutes(defaultDeps()))(event);
