/**
 * Checks a running copy of the app over HTTP.
 *   node scripts/smoke.mjs https://xxxx.cloudfront.net     what a visitor sees; changes nothing
 *   ID_TOKEN=... node scripts/smoke.mjs https://xxxx...    also logs, edits and deletes a run
 *   node scripts/smoke.mjs --api http://localhost:3001     the same run checks on the local API
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const local = process.argv[2] === "--api";
const target = process.argv[local ? 3 : 2]?.replace(/\/$/, "");
if (!target) throw new Error("usage: smoke.mjs <site url> | --api <api url>");

async function check(name, fn) {
  try {
    await fn();
    console.log(`ok    ${name}`);
  } catch (e) {
    console.error(`FAIL  ${name}\n      ${e.message}`);
    process.exitCode = 1;
  }
}

let api = target;
if (!local) {
  await check("the site is served over HTTPS with security headers", async () => {
    const res = await fetch(target);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /<div id="root">/);
    assert.ok(res.headers.get("strict-transport-security"), "no strict-transport-security header");
  });
  const config = await (await fetch(`${target}/config.json`)).json();
  api = config.apiUrl;
  await check("config.json names the API and the sign-in client", () => {
    assert.match(config.apiUrl, /^https:\/\//);
    assert.ok(config.region && config.userPoolClientId);
  });
  await check("every route refuses a caller who is not signed in", async () => {
    for (const [method, path] of [["GET", "/runs"], ["GET", "/runs/x"], ["GET", "/stats"], ["POST", "/runs"],
      ["PUT", "/runs/x"], ["DELETE", "/runs/x"], ["PUT", "/goal"]]) {
      assert.equal((await fetch(api + path, { method })).status, 401, `${method} ${path}`);
    }
  });
  await check("the browser may call the API from the site and from nowhere else", async () => {
    const allowed = async (origin) => (await fetch(`${api}/runs`, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" },
    })).headers.get("access-control-allow-origin");
    assert.equal(await allowed(target), target);
    assert.equal(await allowed("https://example.com"), null);
  });
}

if (local || process.env.ID_TOKEN) {
  const call = async (method, path, body) => {
    const res = await fetch(api + path, {
      method, body: body && JSON.stringify(body),
      headers: { "content-type": "application/json", ...(local ? {} : { authorization: `Bearer ${process.env.ID_TOKEN}` }) },
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  };
  const id = `smoke-${randomUUID()}`;
  const run = { startedAt: new Date(Date.now() - 3_600_000).toISOString(), distanceKm: 5, durationSec: 1500 };

  await check("a run is stored once, even when the request is sent twice", async () => {
    assert.equal((await call("POST", "/runs", { ...run, id })).status, 201);
    assert.equal((await call("POST", "/runs", { ...run, id })).status, 200);
    const { body } = await call("GET", "/runs?limit=100");
    assert.equal(body.runs.filter((r) => r.id === id).length, 1);
  });
  await check("an edit from an out-of-date copy is refused", async () => {
    assert.equal((await call("PUT", `/runs/${id}`, { ...run, distanceKm: 6, version: 1 })).status, 200);
    assert.equal((await call("PUT", `/runs/${id}`, { ...run, distanceKm: 7, version: 1 })).status, 409);
    assert.equal((await call("GET", `/runs/${id}`)).body.distanceKm, 6);
  });
  await check("the statistics include the run", async () => {
    const { status, body } = await call("GET", "/stats?weeks=8&tz=Asia/Kolkata");
    assert.equal(status, 200);
    assert.ok(body.totalRuns >= 1);
  });
  await check("an impossible pace is refused", async () => {
    assert.equal((await call("POST", "/runs", { ...run, distanceKm: 100, durationSec: 60 })).status, 400);
  });
  await check("a deleted run is gone", async () => {
    assert.equal((await call("DELETE", `/runs/${id}`)).status, 204);
    assert.equal((await call("GET", `/runs/${id}`)).status, 404);
  });
}
