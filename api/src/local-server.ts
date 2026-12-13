/**
 * Local development: serves the Lambda handlers over HTTP on :3001, as API Gateway would, against
 * DynamoDB Local. Not used in AWS.
 *   docker run -d -p 127.0.0.1:8001:8000 amazon/dynamodb-local:3.3.2 -jar DynamoDBLocal.jar -inMemory -sharedDb
 *   npm run dev --workspace api
 */
import { createServer } from "node:http";

import { CreateTableCommand, DescribeTableCommand, DynamoDBClient, ResourceNotFoundException } from "@aws-sdk/client-dynamodb";
import type { APIGatewayProxyEventV2 } from "aws-lambda";

import { read, write } from "./handlers";
import { createTableInput } from "./table";

process.env.DEV_AUTH = "1";
process.env.DYNAMODB_ENDPOINT ??= "http://127.0.0.1:8001";
process.env.AWS_REGION ??= "local";
process.env.AWS_ACCESS_KEY_ID ??= "local";
process.env.AWS_SECRET_ACCESS_KEY ??= "local";
process.env.TABLE_NAME ??= "runs";
const PORT = Number(process.env.PORT ?? 3001);

const ROUTES: Array<[string, RegExp, typeof read]> = [
  ["GET /runs", /^\/runs$/, read], ["GET /runs/{id}", /^\/runs\/([^/]+)$/, read], ["GET /stats", /^\/stats$/, read],
  ["POST /runs", /^\/runs$/, write], ["PUT /runs/{id}", /^\/runs\/([^/]+)$/, write],
  ["DELETE /runs/{id}", /^\/runs\/([^/]+)$/, write], ["PUT /goal", /^\/goal$/, write],
];

async function ensureTable() {
  const client = new DynamoDBClient({ endpoint: process.env.DYNAMODB_ENDPOINT });
  try {
    await client.send(new DescribeTableCommand({ TableName: process.env.TABLE_NAME }));
  } catch (e) {
    if (!(e instanceof ResourceNotFoundException)) throw e;
    await client.send(new CreateTableCommand(createTableInput(process.env.TABLE_NAME!)));
    console.log(`created table ${process.env.TABLE_NAME}`);
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname.replace(/^\/api/, "");
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  for (const [routeKey, pattern, handler] of ROUTES) {
    const m = pattern.exec(path);
    if (!m || !routeKey.startsWith(`${req.method} `)) continue;
    const event = {
      version: "2.0", routeKey, rawPath: path, rawQueryString: url.search.slice(1),
      headers: req.headers as Record<string, string>,
      queryStringParameters: url.searchParams.size ? Object.fromEntries(url.searchParams) : undefined,
      pathParameters: m[1] ? { id: decodeURIComponent(m[1]) } : undefined,
      body: chunks.length ? Buffer.concat(chunks).toString("utf8") : undefined,
      isBase64Encoded: false,
      requestContext: { requestId: `local-${Date.now()}`, routeKey },
    } as unknown as APIGatewayProxyEventV2;
    const out = await handler(event);
    res.writeHead(out.statusCode ?? 200, out.headers as Record<string, string>).end(out.body);
    return;
  }
  res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "not found" }));
}).listen(PORT, async () => {
  await ensureTable();
  console.log(`API on http://localhost:${PORT} (DynamoDB at ${process.env.DYNAMODB_ENDPOINT})`);
});
