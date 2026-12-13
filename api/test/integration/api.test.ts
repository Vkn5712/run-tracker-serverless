/**
 * Against a real DynamoDB engine (DynamoDB Local): the conditional writes, the index and pagination
 * behave as DynamoDB does, not as a mock assumes. Needs DYNAMODB_ENDPOINT (CI starts the container).
 */
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

import { makeHandler, readRoutes, writeRoutes } from "../../src/handlers";
import { RunStore } from "../../src/store";
import { createTableInput } from "../../src/table";
import { event, parse } from "../events";

const endpoint = process.env.DYNAMODB_ENDPOINT ?? "http://127.0.0.1:8001";
const table = `runs-it-${Date.now()}`;
const raw = new DynamoDBClient({ endpoint, region: "local", credentials: { accessKeyId: "local", secretAccessKey: "local" } });
const db = DynamoDBDocumentClient.from(raw, { marshallOptions: { removeUndefinedValues: true } });
let clock = new Date("2026-12-16T12:00:00Z");
const deps = { store: new RunStore(db, table), now: () => clock };
const read = makeHandler(readRoutes(deps));
const write = makeHandler(writeRoutes(deps));

beforeAll(async () => {
  jest.spyOn(console, "log").mockImplementation(() => {});
  await raw.send(new CreateTableCommand(createTableInput(table)));
});
afterAll(async () => {
  await raw.send(new DeleteTableCommand({ TableName: table }));
  raw.destroy();
});

const post = (user: string, body: unknown) => write(event("POST /runs", { user, body }));
const runOn = (day: number, km: number, sec: number, id?: string) =>
  ({ id, startedAt: `2026-12-${String(day).padStart(2, "0")}T06:30:00+05:30`, distanceKm: km, durationSec: sec });

test("create, read back, retry safely", async () => {
  const first = await post("alice", runOn(1, 5, 1500, "r1"));
  expect(first.statusCode).toBe(201);
  const retry = await post("alice", runOn(1, 5, 1500, "r1"));
  expect(retry.statusCode).toBe(200);
  expect(parse(retry)).toEqual(parse(first));
  expect((await post("alice", runOn(1, 7, 2100, "r1"))).statusCode).toBe(409);
  expect(parse(await read(event("GET /runs/{id}", { user: "alice", id: "r1" }))).distanceKm).toBe(5);
});

test("users cannot see each other's runs", async () => {
  expect((await read(event("GET /runs/{id}", { user: "bob", id: "r1" }))).statusCode).toBe(404);
  expect(parse(await read(event("GET /runs", { user: "bob" }))).runs).toEqual([]);
  expect((await write(event("DELETE /runs/{id}", { user: "bob", id: "r1" }))).statusCode).toBe(404);
});

test("lists newest first across pages, by date and not by insertion order", async () => {
  for (const [day, id] of [[3, "r3"], [10, "r10"], [2, "r2"], [7, "r7"]] as const) {
    await post("alice", runOn(day, 5, 1600, id));
  }
  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    const page = parse(await read(event("GET /runs", { user: "alice", query: { limit: "2", ...(cursor ? { cursor } : {}) } })));
    ids.push(...page.runs.map((r: { id: string }) => r.id));
    cursor = page.cursor;
  } while (cursor);
  expect(ids).toEqual(["r10", "r7", "r3", "r2", "r1"]);
});

test("optimistic locking: of two edits from the same version, the second gets a 409", async () => {
  const base = parse(await read(event("GET /runs/{id}", { user: "alice", id: "r7" })));
  const a = await write(event("PUT /runs/{id}", { user: "alice", id: "r7", body: { ...runOn(7, 6, 1900), version: base.version } }));
  const b = await write(event("PUT /runs/{id}", { user: "alice", id: "r7", body: { ...runOn(7, 9, 2900), version: base.version } }));
  expect(a.statusCode).toBe(200);
  expect(parse(a).version).toBe(base.version + 1);
  expect(b.statusCode).toBe(409);
  expect(parse(await read(event("GET /runs/{id}", { user: "alice", id: "r7" }))).distanceKm).toBe(6);
});

test("moving a run to another date moves it in the date index too", async () => {
  const r2 = parse(await read(event("GET /runs/{id}", { user: "alice", id: "r2" })));
  await write(event("PUT /runs/{id}", { user: "alice", id: "r2", body: { ...runOn(15, 5, 1600), version: r2.version } }));
  const page = parse(await read(event("GET /runs", { user: "alice", query: { limit: "1" } })));
  expect(page.runs[0].id).toBe("r2");
});

test("stats, goal and delete", async () => {
  clock = new Date("2026-12-16T12:00:00+05:30");
  expect((await write(event("PUT /goal", { user: "alice", body: { weeklyKm: 20 } }))).statusCode).toBe(200);
  const s = parse(await read(event("GET /stats", { user: "alice", query: { weeks: "3" } })));
  expect(s.totalRuns).toBe(5);
  expect(s.weeks.map((w: { week: string }) => w.week)).toEqual(["2026-W49", "2026-W50", "2026-W51"]);
  expect(s.weeks[2]).toMatchObject({ distanceKm: 5, runs: 1 });            // r2, moved to the 15th
  expect(s.goal).toEqual({ goalKm: 20, doneKm: 5, remainingKm: 15, percent: 25 });
  expect(s.personalBests.fastest5k.runId).toBe("r1");                      // 5:00 /km
  expect((await write(event("DELETE /runs/{id}", { user: "alice", id: "r1" }))).statusCode).toBe(204);
  expect(parse(await read(event("GET /stats", { user: "alice" }))).totalRuns).toBe(4);
});
