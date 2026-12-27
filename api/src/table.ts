/**
 * The DynamoDB table, defined once and used by the CDK stack, the local dev server and the
 * integration tests, so the three cannot drift apart.
 *
 * Single-table design, one partition per user:
 *   run:   pk = USER#<userId>  sk = RUN#<runId>     dateKey = <startedAt in UTC>#<runId>
 *   goal:  pk = USER#<userId>  sk = GOAL#WEEKLY     (no dateKey, so it stays out of the index)
 *
 * byDate is a local secondary index: same partition key, sorted by dateKey. "My runs, newest
 * first" and "my runs since Monday" are single Query calls. An LSI (rather than a GSI) because the
 * partition key is the same and it allows strongly consistent reads; the cost is a 10 GB limit per
 * user, which a running log will not reach.
 */
import type { CreateTableCommandInput } from "@aws-sdk/client-dynamodb";

export const TABLE = {
  partitionKey: "pk",
  sortKey: "sk",
  dateIndex: "byDate",
  dateKey: "dateKey",
} as const;

/**
 * Provisioned, not on-demand: AWS's always-free DynamoDB allowance is 25 read and 25 write units
 * a month and does not cover on-demand requests. It is also a hard ceiling on what the table can cost.
 */
export const CAPACITY = { read: 25, write: 25 } as const;

export const userKey = (userId: string) => `USER#${userId}`;
export const runKey = (runId: string) => `RUN#${runId}`;
export const GOAL_KEY = "GOAL#WEEKLY";
export const dateKey = (startedAt: string, runId: string) => `${new Date(startedAt).toISOString()}#${runId}`;

export function createTableInput(tableName: string): CreateTableCommandInput {
  return {
    TableName: tableName,
    BillingMode: "PROVISIONED",
    ProvisionedThroughput: { ReadCapacityUnits: CAPACITY.read, WriteCapacityUnits: CAPACITY.write },
    AttributeDefinitions: [
      { AttributeName: TABLE.partitionKey, AttributeType: "S" },
      { AttributeName: TABLE.sortKey, AttributeType: "S" },
      { AttributeName: TABLE.dateKey, AttributeType: "S" },
    ],
    KeySchema: [
      { AttributeName: TABLE.partitionKey, KeyType: "HASH" },
      { AttributeName: TABLE.sortKey, KeyType: "RANGE" },
    ],
    LocalSecondaryIndexes: [{
      IndexName: TABLE.dateIndex,
      KeySchema: [
        { AttributeName: TABLE.partitionKey, KeyType: "HASH" },
        { AttributeName: TABLE.dateKey, KeyType: "RANGE" },
      ],
      Projection: { ProjectionType: "ALL" },
    }],
  };
}
