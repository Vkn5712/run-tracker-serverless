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
| Infrastructure | AWS CDK: DynamoDB, Cognito, Lambda, HTTP API, S3 + CloudFront, CloudWatch alarms | 9 Jest assertions on the synthesised template |
| CI/CD | GitHub Actions | typecheck, all tests, coverage thresholds, build, `cdk synth`; deploy through OIDC |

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

**This has not been deployed.** Everything up to `cdk synth` runs in CI without an AWS account;
deploying needs one, and the CI deploy job stays skipped until it is set up:

1. `npx cdk bootstrap` once in the target account and region (default `ap-south-1`, Mumbai).
2. Create an IAM role that trusts GitHub's OIDC provider for this repository, and save its ARN as
   the repository variable `AWS_DEPLOY_ROLE_ARN`. No AWS keys are stored in GitHub.
3. Push to `main`. The stack prints the site URL, API URL and Cognito client id, and writes
   `config.json` next to the site so the app finds its API.

At personal scale this fits in the AWS free tier for Lambda, DynamoDB on-demand, API Gateway,
Cognito and CloudFront, but check current pricing before deploying.

## Layout

```
api/     domain logic, DynamoDB store, Lambda handlers, local dev server, tests
web/     React app and its tests
infra/   CDK stack and its tests
```

## License

MIT
