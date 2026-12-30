# CampusGigs Backend

Express 5 REST API and Socket.IO server for the CampusGigs campus marketplace. It owns authentication, the task lifecycle, persisted notifications, and the proxy call to the AI service.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start with nodemon on changes |
| `npm start` | Production entry point (`node server.js`) |
| `npm test` | Run the `node:test` suite |
| `npm run test:e2e` | End-to-end lifecycle check against a throwaway local database |

Requires Node.js 20+ and a reachable PostgreSQL instance.

## Configuration

Copy `.env.example` to `.env` and set at least `DATABASE_URL` and `JWT_SECRET`. Configuration is validated at startup with Zod; the process exits with a readable error if a required value is missing or malformed.

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | no | `development` (default), `test`, `production` |
| `PORT` | no | Defaults to `3000` |
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `JWT_SECRET` | yes | 32+ random characters; production refuses to start below 32 |
| `CORS_ORIGINS` | no | Comma-separated origins, defaults to `http://localhost:5173` |
| `AI_SERVICE_URL` | no | Base URL of the FastAPI AI service |
| `AI_SERVICE_TOKEN` | no | Shared secret sent as `X-Internal-Token`; required in production whenever `AI_SERVICE_URL` is set |
| `AI_AGENT_DAILY_LIMIT` | no | Valid agent requests per authenticated user per UTC day (default `20`) |
| `TRUST_PROXY` | no | Trusted proxy hop count (`false` when directly exposed) |
| `LOG_LEVEL` | no | `error` / `warn` / `info` / `debug` |
| `TEST_DATABASE_URL` | tests | Loopback PostgreSQL test database |

Never commit `.env` or real secrets.

## API Overview

All endpoints are prefixed with `/api`. JSON bodies are limited to 32 KB and validated with Zod; invalid input returns `400` with a `message` and field `errors`.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | – | Create an account |
| `POST` | `/api/auth/login` | – | Obtain a 1-hour JWT |
| `GET` | `/api/auth/me` | JWT | Current user profile |
| `GET` | `/api/tasks` | – | Browse tasks (`status`, `minReward`, `maxReward`, `page`, `limit`) |
| `POST` | `/api/tasks` | JWT | Publish a task |
| `GET` | `/api/tasks/my/posted` | JWT | Tasks created by the caller (`page`, `limit`) |
| `GET` | `/api/tasks/my/accepted` | JWT | Tasks accepted by the caller (`page`, `limit`) |
| `GET` | `/api/tasks/:id` | – | Task detail (participants exposed by name only) |
| `PATCH` | `/api/tasks/:id/accept` | JWT | Accept an open task |
| `PATCH` | `/api/tasks/:id/submit` | JWT | Submit an accepted task you hold for confirmation |
| `PATCH` | `/api/tasks/:id/confirm` | JWT | Confirm a submitted task you posted as completed |
| `PATCH` | `/api/tasks/:id/cancel` | JWT | Cancel your own open task |
| `GET` | `/api/notifications` | JWT | List notifications (`page`, `limit`) |
| `PATCH` | `/api/notifications/:id/read` | JWT | Mark a notification as read |
| `POST` | `/api/ai/chat` | JWT | Ask the campus assistant (rate limited) |
| `POST` | `/api/ai/agent` | JWT | Search tasks, prepare drafts, or look up campus policies (rate limited) |
| `GET` | `/health` | – | Readiness probe |

List responses keep the existing array fields and add a `pagination` object (`page`, `limit`, `total`, `totalPages`, `hasNextPage`, `hasPrevPage`).

### Agent proxy

Call `POST /api/ai/agent` with the user's bearer token, up to ten messages, and an IANA timezone.

```json
{
  "history": [{"role": "user", "content": "Find library tasks under 100."}],
  "timezone": "Asia/Kolkata"
}
```

The proxy sends only `history`, `timezone`, and the configured service-to-service token to FastAPI. It returns `reply`, `tasks`, `draft`, and `sources`, with a 45-second upstream deadline. Configure matching values of `AI_SERVICE_TOKEN` in Express and FastAPI.

The agent has its own per-IP allowance of 15 requests per minute per Express process. Valid requests admitted by that limiter count toward the daily user quota even if the AI service fails. PostgreSQL shares the daily quota across backend instances. Agent traffic clears expired counters. Daily quota responses return `429` with `Retry-After` set to the time remaining until midnight UTC.

### Task lifecycle

`open -> accepted -> submitted -> completed`, with `cancelled` available only while a task is open. Every transition is a single atomic `findOneAndUpdate` guarded by the expected current status, so concurrent accept/submit/confirm/cancel requests cannot double-apply or corrupt state. A submission left unconfirmed for 72 hours is auto-completed on the next task read (no background job).

### Realtime notifications

Task events persist a notification in PostgreSQL and emit it to the recipient's Socket.IO room (`user:<id>`). Socket connections authenticate with the same JWT and are rejected without a valid token.

## Testing

`npm test` runs against disposable schemas in the dedicated loopback database configured by `TEST_DATABASE_URL`. Create the `campusgigs_test` database and give the test role schema creation privileges. The helper rejects hosted URLs and database names outside the test namespace.

Use `npm run test:e2e` for the local HTTP and Socket.IO lifecycle checks. Use the [staging verification checklist](../docs/staging-deployment.md#10-verification) to exercise agent search, draft editing and posting, and policy answers through the frontend.

## Operations

### PostgreSQL migration rehearsal

The API runs on PostgreSQL. The importer is a local rehearsal tool for copying legacy MongoDB data.

From `backend/`, point `MIGRATION_MONGO_URI` at a quiescent local MongoDB copy and `DATABASE_URL` at a dedicated local PostgreSQL database. Both database names must begin with `campusgigs_migration_`.

```bash
npx prisma generate
npx prisma migrate deploy
node scripts/import-mongo.mjs
node scripts/import-mongo.mjs --apply
```

The first import verifies rows and relationships inside a transaction and rolls it back. Apply commits the verified rows. Repeating apply against the same source preserves IDs and updates the same rows. The importer refuses a destination with unrelated rows and excludes expired quota counters. Keep the source copy unchanged during the rehearsal.

### Schema and query behavior

The schema links tasks to creators and assignees, reviews to tasks and participants, and notifications to recipients and optional tasks. Required relations use foreign keys. Existing hex IDs and timestamps are copied into PostgreSQL. The API serializers retain `_id` and the route-specific participant fields.

Task acceptance uses a single conditional update equivalent to the following SQL. A returned row identifies the request that won the claim. An empty result keeps the existing unavailable-task response. Submit, confirm, cancel, and auto-confirm use the same pattern with their own predicates.

```sql
UPDATE "Task"
SET "status" = 'accepted', "assignedToId" = $2, "updatedAt" = $3
WHERE "id" = $1 AND "status" = 'open' AND "createdById" <> $2
  AND ("deadline" IS NULL OR "deadline" > $3)
RETURNING *;
```

Listing builds one filter for the page and total count. For open tasks it requires an unset or future deadline. Optional reward bounds are combined with an OR across `title`, `description`, `pickupLocation`, and `dropLocation` using parameterized `ILIKE` substring comparisons. The input escapes SQL wildcard characters. Rows sort by `createdAt DESC, id DESC` before applying limit and offset.

Review creation and the rating increment share a transaction. The unique task/reviewer constraint rejects competing duplicate reviews with HTTP 409.

### Prisma advisory triage

Prisma 6.19.0 is pinned. Scoped npm overrides update the two affected dependencies of `@prisma/config` to `deepmerge-ts@8.0.3` and `effect@3.22.6`. Verify the pinned CLI and generated client together when changing these overrides. The MongoDB driver is a development dependency used by the legacy importer.

* `GET /health` answers `{ "status": "ok" }`; the HTTP server only starts listening after PostgreSQL connects.
* `SIGTERM`/`SIGINT` stop accepting connections, close Socket.IO, disconnect PostgreSQL, and exit; a 10-second timer forces exit if shutdown stalls.
* Generate the Prisma client with `npx prisma generate` and apply `npx prisma migrate deploy` before starting the API.
* `helmet` sets security headers; auth and AI endpoints are rate limited.
