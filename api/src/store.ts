import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand,
  type QueryCommandInput,
} from "@aws-sdk/lib-dynamodb";

import type { Run } from "./domain/runs";
import type { RunInput } from "./domain/validation";
import { dateKey, GOAL_KEY, runKey, TABLE, userKey } from "./table";

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly details?: Record<string, string>) {
    super(message);
  }
}

type Item = Run & { pk: string; sk: string; dateKey: string };

const toRun = (item: Record<string, unknown>): Run => {
  const { pk: _pk, sk: _sk, dateKey: _dk, ...run } = item as Item;
  return run;
};

const sameInput = (run: Run, input: RunInput) =>
  run.startedAt === input.startedAt && run.distanceKm === input.distanceKm && run.durationSec === input.durationSec &&
  run.effort === input.effort && run.notes === input.notes;

export function documentClient(): DynamoDBDocumentClient {
  const endpoint = process.env.DYNAMODB_ENDPOINT;   // DynamoDB Local in development and CI
  return DynamoDBDocumentClient.from(new DynamoDBClient(endpoint ? { endpoint } : {}), {
    marshallOptions: { removeUndefinedValues: true },
  });
}

export class RunStore {
  constructor(private readonly db: DynamoDBDocumentClient, private readonly table: string) {}

  /**
   * Idempotent create: the client may send its own id, and repeating the same request returns
   * the original run (created: false) instead of a duplicate. Reusing an id for a different run
   * is a 409.
   */
  async create(userId: string, runId: string, input: RunInput, now: Date): Promise<{ run: Run; created: boolean }> {
    const run: Run = { id: runId, ...input, createdAt: now.toISOString(), version: 1 };
    try {
      await this.db.send(new PutCommand({
        TableName: this.table,
        Item: { pk: userKey(userId), sk: runKey(runId), dateKey: dateKey(input.startedAt, runId), ...run },
        ConditionExpression: "attribute_not_exists(pk)",
      }));
      return { run, created: true };
    } catch (e) {
      if (!(e instanceof ConditionalCheckFailedException)) throw e;
      const existing = await this.get(userId, runId);
      if (existing && sameInput(existing, input)) return { run: existing, created: false };
      throw new HttpError(409, `run id ${runId} is already used for a different run`);
    }
  }

  async get(userId: string, runId: string): Promise<Run | null> {
    const r = await this.db.send(new GetCommand({
      TableName: this.table, Key: { pk: userKey(userId), sk: runKey(runId) }, ConsistentRead: true,
    }));
    return r.Item ? toRun(r.Item) : null;
  }

  /** Newest first. The cursor is DynamoDB's LastEvaluatedKey, opaque to the client. */
  async list(userId: string, limit: number, cursor?: string): Promise<{ runs: Run[]; cursor?: string }> {
    let start: Record<string, unknown> | undefined;
    if (cursor) {
      try {
        start = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
      } catch {
        throw new HttpError(400, "invalid cursor");
      }
      // A cursor is only valid for the user it was issued to.
      if (!start || typeof start !== "object" || start.pk !== userKey(userId)) throw new HttpError(400, "invalid cursor");
    }
    const r = await this.db.send(new QueryCommand({
      TableName: this.table,
      IndexName: TABLE.dateIndex,
      KeyConditionExpression: "pk = :pk",
      ExpressionAttributeValues: { ":pk": userKey(userId) },
      ScanIndexForward: false,
      Limit: limit,
      ExclusiveStartKey: start,
    }));
    return {
      runs: (r.Items ?? []).map(toRun),
      cursor: r.LastEvaluatedKey ? Buffer.from(JSON.stringify(r.LastEvaluatedKey)).toString("base64url") : undefined,
    };
  }

  /** Every run, or only those since an instant, following pagination to the end. */
  async all(userId: string, sinceIso?: string): Promise<Run[]> {
    const input: QueryCommandInput = {
      TableName: this.table,
      IndexName: TABLE.dateIndex,
      KeyConditionExpression: sinceIso ? "pk = :pk AND dateKey >= :since" : "pk = :pk",
      ExpressionAttributeValues: sinceIso ? { ":pk": userKey(userId), ":since": sinceIso } : { ":pk": userKey(userId) },
    };
    const runs: Run[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const r = await this.db.send(new QueryCommand({ ...input, ExclusiveStartKey: start }));
      runs.push(...(r.Items ?? []).map(toRun));
      start = r.LastEvaluatedKey;
    } while (start);
    return runs;
  }

  /** Optimistic locking: the update only applies if the stored version is the one the client last read. */
  async update(userId: string, runId: string, input: RunInput, expectedVersion: number): Promise<Run> {
    try {
      const r = await this.db.send(new UpdateCommand({
        TableName: this.table,
        Key: { pk: userKey(userId), sk: runKey(runId) },
        UpdateExpression: "SET startedAt = :startedAt, dateKey = :dateKey, distanceKm = :distanceKm, " +
          "durationSec = :durationSec, #version = #version + :one" +
          (input.effort !== undefined ? ", effort = :effort" : "") + (input.notes !== undefined ? ", notes = :notes" : "") +
          (input.effort === undefined || input.notes === undefined
            ? " REMOVE " + [input.effort === undefined && "effort", input.notes === undefined && "notes"].filter(Boolean).join(", ")
            : ""),
        ConditionExpression: "attribute_exists(pk) AND #version = :expected",
        ExpressionAttributeNames: { "#version": "version" },
        ExpressionAttributeValues: {
          ":startedAt": input.startedAt, ":dateKey": dateKey(input.startedAt, runId), ":distanceKm": input.distanceKm,
          ":durationSec": input.durationSec, ":one": 1, ":expected": expectedVersion,
          ...(input.effort !== undefined ? { ":effort": input.effort } : {}),
          ...(input.notes !== undefined ? { ":notes": input.notes } : {}),
        },
        ReturnValues: "ALL_NEW",
      }));
      return toRun(r.Attributes ?? {});
    } catch (e) {
      if (!(e instanceof ConditionalCheckFailedException)) throw e;
      const current = await this.get(userId, runId);
      if (!current) throw new HttpError(404, `no run ${runId}`);
      throw new HttpError(409, `run ${runId} was changed by someone else (now version ${current.version}); reload and try again`);
    }
  }

  async remove(userId: string, runId: string): Promise<void> {
    try {
      await this.db.send(new DeleteCommand({
        TableName: this.table, Key: { pk: userKey(userId), sk: runKey(runId) }, ConditionExpression: "attribute_exists(pk)",
      }));
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) throw new HttpError(404, `no run ${runId}`);
      throw e;
    }
  }

  async getGoal(userId: string): Promise<number | null> {
    const r = await this.db.send(new GetCommand({ TableName: this.table, Key: { pk: userKey(userId), sk: GOAL_KEY } }));
    return typeof r.Item?.weeklyKm === "number" ? r.Item.weeklyKm : null;
  }

  async putGoal(userId: string, weeklyKm: number): Promise<void> {
    await this.db.send(new PutCommand({ TableName: this.table, Item: { pk: userKey(userId), sk: GOAL_KEY, weeklyKm } }));
  }
}
