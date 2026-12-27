# Run log: React, TypeScript, AWS Lambda and DynamoDB

[![ci](https://github.com/Vkn5712/run-tracker-serverless/actions/workflows/ci.yml/badge.svg)](https://github.com/Vkn5712/run-tracker-serverless/actions/workflows/ci.yml)

A full-stack running log: log runs, see weekly distance against a goal, pace, personal bests and
streaks. React front end, a Node.js/TypeScript API on AWS Lambda, DynamoDB for storage, Cognito
sign-in, and the whole AWS setup as code (CDK), tested with Jest at every layer.

![The app running locally against DynamoDB Local, rejecting an impossible pace](docs/screenshot.png)

| Layer | Built with | Tests |
|---|---|---|
| Domain logic (pace, ISO weeks, totals, bests, streaks, validation) | TypeScript, Zod | 31 Jest tests, **written before the code** (see the git history) |
| API | Lambda handlers (Node.js 24, ARM64) behind an API Gateway HTTP API | 22 Jest tests with a mocked DynamoDB client, 6 against DynamoDB Local |
| Storage | DynamoDB, single-table design | the integration tests above |
| Front end | React 19, Vite, no UI library | 31 Jest + React Testing Library tests |
| Infrastructure | AWS CDK: DynamoDB, Cognito, Lambda, HTTP API, S3 + CloudFront, CloudWatch alarms | 14 Jest assertions on the synthesised templates |
| CI/CD | GitHub Actions | typecheck, all tests, coverage thresholds, build, `cdk synth`; deploy through OIDC, then check the live site |

## Design

**API**

| Route | Function | What it does |
|---|---|---|
| `POST /runs` | write | log a run; the client sends its own id, so a retry after a dropped connection returns the original run instead of a duplicate |
| `GET /runs?limit&cursor` | read | newest first, paginated with an opaque cursor that only works for the user it was issued to |
| `GET /runs/{id}` | read | one run |
| `PUT /runs/{id}` | write | edit with **optimistic locking**: the request carries the version the client read, and a stale edit gets 409 instead of overwriting someone else's change |
| `DELETE /runs/{id}` | write | conditional delete: 404 if it was not there |
| `GET /stats?weeks&tz` | read | weekly totals in the runner's time zone, personal bests, streak, goal progress |
| `PUT /goal` | write | weekly distance goal |

**DynamoDB, one table** ([`api/src/table.ts`](api/src/table.ts)): every item for a user shares the
partition `USER#<id>`, so one user's data can never come back in another's query. Runs are
`RUN#<id>`; the goal is `GOAL#WEEKLY`. A local secondary index `byDate` (sort key
`<startedAt in UTC>#<id>`) gives "newest first" and "since Monday" as single queries. The goal has
no date key, so it stays out of the index. The table definition lives in one module that the CDK
stack, the local server and the integration tests all import, and an infrastructure test checks
the deployed table matches it.

**Least privilege**: GET routes run in a function that can only read the table; writes run in a
second function. An infrastructure test reads the generated IAM policies and fails if the read
function ever gets `PutItem`, `UpdateItem` or `DeleteItem`.

**One set of validation rules**: the browser imports the API's validation module, so "faster than
2:00 /km" (usually metres typed as kilometres) is caught before the request is sent, and the API
checks it again. Start times must carry a time zone offset, and weeks are ISO weeks in the
runner's own time zone (a run at 03:30 Monday in India is Sunday night in UTC).

**Other choices**
- Lambda on ARM64 (Graviton), which is cheaper per request; 10-second timeouts; logs kept 30 days.
- API throttled to 20 requests/s with bursts of 40, so a buggy client cannot run up the bill.
- CORS allows the site's own CloudFront origin and localhost only.
- The site bucket is private and served only through CloudFront (origin access control) over HTTPS.
- DynamoDB runs on provisioned capacity (25 read and 25 write units), which is what the always-free
  allowance covers; on-demand requests are not in it. It also caps what the table can cost.
- Point-in-time recovery and deletion protection on the table, which is kept if the stack is deleted.
- Cognito sign-in without an SDK (three JSON calls); the token lives in `sessionStorage`.
- Alarms on API 5xx and on unhandled errors in either function.
- **Trade-off:** `/stats` reads all of a user's runs to work out personal bests. That is fine for a
  personal log; at scale, the bests would be kept up to date from a DynamoDB stream instead.

## Run it locally

Needs Node.js 22+ and Docker.

```bash
npm ci
npm run dev:db          # DynamoDB Local on :8001
npm run dev:api         # the Lambda handlers on :3001 (signed in as a dev user)
npm run dev:web         # http://localhost:5173
```

```bash
npm test                                      # API, web and infrastructure unit tests
npm run test:integration --workspace api      # against DynamoDB Local
npm run test:coverage --workspace api         # with the coverage thresholds CI enforces
```

## Deploying

**This has not been deployed yet.** Everything up to `cdk synth` runs in CI without an AWS account;
the deploy job stays skipped until an account is set up. That is done once:

```bash
aws login                                                # browser sign-in, no access keys (CLI 2.32+)
scripts/aws-setup.sh <12-digit account id> <alert email>
```

The script stops unless the signed-in account is the one you typed. It then:

1. runs `cdk bootstrap` (default region `ap-south-1`, Mumbai);
2. deploys `RunTrackerGitHub`: a role that GitHub Actions can assume through OIDC, and a budget that
   emails you if a month's usage passes one dollar;
3. limits the GitHub `production` environment to `main`, saves the role's ARN as a repository
   variable, and starts the first deployment.

No AWS keys are stored in GitHub. From then on every push to `main` deploys, and
[`scripts/smoke.mjs`](scripts/smoke.mjs) checks the live site: HTTPS and security headers, every route
refusing anonymous callers, and CORS. Given an `ID_TOKEN` it also logs, edits and deletes a run. CI
runs those same run checks against the local API.

**The trust policy names this repository by id.** GitHub repositories created after 15 July 2026 send
an immutable subject (`repo:owner@id/name@id:...`), so the older `repo:owner/name:...` form never
matches. In a fork, change `GITHUB_SUBJECT` in
[`infra/lib/github-deploy-stack.ts`](infra/lib/github-deploy-stack.ts) and `repo` in the script.

**The deploy role is powerful.** It has no rights of its own, but the CDK roles it steps into can
create anything in the account (the `cdk bootstrap` default). Use an account that holds nothing else.

**Cost.** Lambda, DynamoDB, Cognito and CloudFront have allowances that personal use stays well inside.
API Gateway's lasts 12 months, and point-in-time recovery is billed by table size, so expect
cents rather than exactly zero. AWS accounts opened since July 2025 can start on a free plan that
cannot be charged, but it **closes the account, and the site with it, after six months** or when the
credits run out, unless you upgrade. Check [current terms](https://aws.amazon.com/free/).

## Layout

```
api/     domain logic, DynamoDB store, Lambda handlers, local dev server, tests
web/     React app and its tests
infra/   CDK stacks and their tests
scripts/ one-time AWS setup, live-site check
```

## License

MIT
