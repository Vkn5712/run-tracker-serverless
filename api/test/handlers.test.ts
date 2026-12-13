import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { mockClient } from "aws-sdk-client-mock";

import { makeHandler, readRoutes, writeRoutes } from "../src/handlers";
import { RunStore } from "../src/store";
import { event, parse } from "./events";

const db = mockClient(DynamoDBDocumentClient);
const now = new Date("2026-12-16T12:00:00Z");
const deps = { store: new RunStore(db as unknown as DynamoDBDocumentClient, "runs"), now: () => now };
const read = makeHandler(readRoutes(deps));
const write = makeHandler(writeRoutes(deps));
const conditionFailed = () => new ConditionalCheckFailedException({ message: "failed", $metadata: {} });
const valid = { startedAt: "2026-12-16T06:00:00+05:30", distanceKm: 5, durationSec: 1500 };

beforeEach(() => {
  db.reset();
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /runs", () => {
  it("stores the run under the caller's partition, only if the id is new", async () => {
    db.on(PutCommand).resolves({});
    const r = await write(event("POST /runs", { body: { ...valid, id: "run-1" } }));
    expect(r.statusCode).toBe(201);
    expect(parse(r)).toMatchObject({ id: "run-1", ...valid, version: 1 });
    const put = db.commandCalls(PutCommand)[0]!.args[0].input;
    expect(put.Item).toMatchObject({ pk: "USER#runner-1", sk: "RUN#run-1", dateKey: "2026-12-16T00:30:00.000Z#run-1" });
    expect(put.ConditionExpression).toBe("attribute_not_exists(pk)");
  });

  it("returns the original run when the same request is repeated (idempotent retry)", async () => {
    db.on(PutCommand).rejects(conditionFailed());
    db.on(GetCommand).resolves({ Item: { pk: "USER#runner-1", sk: "RUN#run-1", id: "run-1", ...valid, version: 1, createdAt: "x" } });
    const r = await write(event("POST /runs", { body: { ...valid, id: "run-1" } }));
    expect(r.statusCode).toBe(200);
    expect(parse(r).id).toBe("run-1");
  });

  it("refuses an id already used for a different run", async () => {
    db.on(PutCommand).rejects(conditionFailed());
    db.on(GetCommand).resolves({ Item: { id: "run-1", ...valid, distanceKm: 8, version: 1, createdAt: "x" } });
    expect((await write(event("POST /runs", { body: { ...valid, id: "run-1" } }))).statusCode).toBe(409);
  });

  it("returns every validation error with field names, and touches nothing", async () => {
    const r = await write(event("POST /runs", { body: { startedAt: "soon", distanceKm: -2, durationSec: 1500 } }));
    expect(r.statusCode).toBe(400);
    expect(Object.keys(parse(r).fields).sort()).toEqual(["distanceKm", "startedAt"]);
    expect(db.calls()).toHaveLength(0);
  });

  it.each([
    ["no body", {}, 400],
    ["malformed JSON", { rawBody: "{nope" }, 400],
    ["oversized body", { rawBody: JSON.stringify({ ...valid, notes: "x".repeat(20_000) }) }, 413],
    ["bad id", { body: { ...valid, id: "../../etc" } }, 400],
  ])("rejects %s", async (_name, opts, status) => {
    expect((await write(event("POST /runs", opts))).statusCode).toBe(status);
  });
});

describe("PUT /runs/{id}", () => {
  it("updates only if the version matches, and bumps it", async () => {
    db.on(UpdateCommand).resolves({ Attributes: { id: "run-1", ...valid, distanceKm: 6, version: 3, createdAt: "x" } });
    const r = await write(event("PUT /runs/{id}", { id: "run-1", body: { ...valid, distanceKm: 6, version: 2 } }));
    expect(r.statusCode).toBe(200);
    const input = db.commandCalls(UpdateCommand)[0]!.args[0].input;
    expect(input.ConditionExpression).toBe("attribute_exists(pk) AND #version = :expected");
    expect(input.ExpressionAttributeValues).toMatchObject({ ":expected": 2, ":distanceKm": 6 });
    expect(input.UpdateExpression).toContain("#version = #version + :one");
    expect(input.UpdateExpression).toContain("REMOVE effort, notes");
  });

  it("is a 409 when someone else changed it first, and a 404 when it is gone", async () => {
    db.on(UpdateCommand).rejects(conditionFailed());
    db.on(GetCommand).resolvesOnce({ Item: { id: "run-1", ...valid, version: 5, createdAt: "x" } }).resolvesOnce({});
    const stale = await write(event("PUT /runs/{id}", { id: "run-1", body: { ...valid, version: 2 } }));
    expect(stale.statusCode).toBe(409);
    expect(parse(stale).error).toContain("version 5");
    expect((await write(event("PUT /runs/{id}", { id: "run-1", body: { ...valid, version: 2 } }))).statusCode).toBe(404);
  });

  it("requires the version the client last read", async () => {
    expect((await write(event("PUT /runs/{id}", { id: "run-1", body: valid }))).statusCode).toBe(400);
  });
});

describe("DELETE /runs/{id}", () => {
  it("deletes conditionally: 204, or 404 if it did not exist", async () => {
    db.on(DeleteCommand).resolvesOnce({}).rejectsOnce(conditionFailed());
    expect((await write(event("DELETE /runs/{id}", { id: "run-1" }))).statusCode).toBe(204);
    expect((await write(event("DELETE /runs/{id}", { id: "run-1" }))).statusCode).toBe(404);
  });
});

describe("GET routes", () => {
  it("lists newest first from the date index and returns an opaque cursor", async () => {
    db.on(QueryCommand).resolves({ Items: [{ pk: "USER#runner-1", sk: "RUN#a", id: "a", ...valid }],
                                   LastEvaluatedKey: { pk: "USER#runner-1", sk: "RUN#a", dateKey: "k" } });
    const r = await read(event("GET /runs", { query: { limit: "1" } }));
    const page = parse(r);
    expect(page.runs[0]).not.toHaveProperty("pk");          // storage keys never leak
    expect(typeof page.cursor).toBe("string");
    const q = db.commandCalls(QueryCommand)[0]!.args[0].input;
    expect(q).toMatchObject({ IndexName: "byDate", ScanIndexForward: false, Limit: 1 });
  });

  it("refuses a cursor issued to another user", async () => {
    const foreign = Buffer.from(JSON.stringify({ pk: "USER#someone-else", sk: "RUN#x" })).toString("base64url");
    expect((await read(event("GET /runs", { query: { cursor: foreign } }))).statusCode).toBe(400);
    expect((await read(event("GET /runs", { query: { cursor: "%%%" } }))).statusCode).toBe(400);
  });

  it("computes stats in the requested time zone", async () => {
    db.on(QueryCommand).resolves({ Items: [{ id: "a", ...valid, version: 1 }] });
    db.on(GetCommand).resolves({ Item: { weeklyKm: 20 } });
    const s = parse(await read(event("GET /stats", { query: { weeks: "2", tz: "Asia/Kolkata" } })));
    expect(s.weeks).toHaveLength(2);
    expect(s.weeks[1]).toEqual({ week: "2026-W51", distanceKm: 5, durationSec: 1500, runs: 1 });
    expect(s.goal).toEqual({ goalKm: 20, doneKm: 5, remainingKm: 15, percent: 25 });
    expect(s.streakDays).toBe(1);
  });

  it.each([["weeks", "0"], ["weeks", "100"], ["limit", "abc"], ["tz", "Mars/Olympus"]])("rejects %s=%s", async (name, value) => {
    const route = name === "limit" ? "GET /runs" : "GET /stats";
    expect((await read(event(route, { query: { [name]: value } }))).statusCode).toBe(400);
  });
});

describe("auth and errors", () => {
  it("is 401 without a signed-in user", async () => {
    expect((await read(event("GET /runs", { user: null }))).statusCode).toBe(401);
  });

  it("hides internal errors behind a 500 and logs them", async () => {
    db.on(GetCommand).rejects(new Error("ProvisionedThroughputExceeded"));
    const r = await read(event("GET /runs/{id}", { id: "a" }));
    expect(r.statusCode).toBe(500);
    expect(parse(r)).toEqual({ error: "internal error" });
    expect(console.error).toHaveBeenCalled();
  });

  it("does not serve write routes from the read function", async () => {
    expect((await read(event("POST /runs", { body: valid }))).statusCode).toBe(404);
  });
});
