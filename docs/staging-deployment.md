# Staging Deployment Guide

This guide describes how to run CampusGigs on a staging environment: the Vite
frontend, the Express + Socket.IO API, the FastAPI AI service, PostgreSQL, and the
persisted Chroma vector store.

Nothing here should ever point at the production database. Use a dedicated
staging PostgreSQL database and disposable test accounts.

## 1. Topology

```text
Browser ── HTTPS ──► Static frontend (dist/)
   │                     │
   │ REST + WebSocket    │ VITE_API_URL / VITE_SOCKET_URL
   ▼                     ▼
Express API (public) ── internal HTTP + X-Internal-Token ──► FastAPI AI service
Express API (public) ◄────── public GET /api/tasks ───────── FastAPI AI service
   │                                                            │
   ▼                                                            ▼
PostgreSQL (staging db)                              chroma_db/ (persistent disk)
```

- The API is the only browser-facing server. Socket.IO runs on the same
  process and port as the REST API.
- The AI service must not be publicly reachable in production; only the API
  needs to call it.
- The frontend is a static bundle; it needs SPA rewrites so client-side routes
  (`/login`, `/dashboard`) resolve to `index.html`.

## 2. Environment variables

### Backend (`backend/`)

| Variable | Required | Staging value |
| --- | --- | --- |
| `NODE_ENV` | yes | `production` (enables fail-closed checks) |
| `PORT` | no | Provided by the host, defaults to `3000` |
| `DATABASE_URL` | yes | Staging connection string, e.g. `postgresql://…/campusgigs_staging` |
| `JWT_SECRET` | yes | 32+ random characters; startup fails below 32 in production |
| `CORS_ORIGINS` | yes | `https://staging-app.example` (comma-separated, exact origins) |
| `AI_SERVICE_URL` | yes | Internal URL of the AI service, e.g. `https://campusgigs-ai-staging.onrender.com` |
| `AI_SERVICE_TOKEN` | yes | Shared secret; must match the AI service value |
| `AI_AGENT_DAILY_LIMIT` | no | Agent requests per authenticated user per UTC day, defaults to `20` |
| `TRUST_PROXY` | recommended | `1` behind one reverse proxy/load balancer, `false` if directly exposed |
| `LOG_LEVEL` | no | `info` (use `debug` only while diagnosing) |

The API refuses to start in production when `AI_SERVICE_URL` and
`AI_SERVICE_TOKEN` are not configured as a pair, or when `JWT_SECRET` is
shorter than 32 characters.

### AI service (`ai-service/`)

| Variable | Required | Staging value |
| --- | --- | --- |
| `APP_ENV` | yes | `production` (refuses to start without a token) |
| `AI_SERVICE_TOKEN` | yes | Same value as the backend |
| `BACKEND_API_URL` | yes for agent search | Express origin reachable from FastAPI, e.g. `https://api-staging.example` |
| `GEMINI_API_KEY` | yes for answers | Gemini API key; never exposed to the browser |
| `GEMINI_EMBEDDING_MODEL` | no | Defaults to `gemini-embedding-2-preview`; must match ingestion |
| `GEMINI_GENERATION_MODEL` | no | Defaults to `gemini-3.6-flash` |

Set `BACKEND_API_URL` to the origin alone. The task search tool appends `/api/tasks` and uses the public listing without forwarding a user token.

### Frontend (`frontend/`)

Build-time variables (Vite inlines them, so rebuild after changing them):

| Variable | Example |
| --- | --- |
| `VITE_API_URL` | `https://api-staging.example/api` |
| `VITE_SOCKET_URL` | `https://api-staging.example` |

These are public values. Never put secrets in `VITE_*` variables.

## 3. Build and start commands

Backend:

```bash
cd backend
npm ci
npx prisma generate
npx prisma migrate deploy
npm start                 # node server.js, listens after PostgreSQL connects
```

AI service:

```bash
cd ai-service
python -m pip install -r requirements.txt
python rag/ingest.py      # once per environment / knowledge update
python -m uvicorn main:app --host 0.0.0.0 --port "$PORT"
```

Frontend:

```bash
cd frontend
npm ci
npm run build             # output in dist/
```

Host `frontend/dist/` on any static host with an SPA rewrite
(`/* -> /index.html`).

## 4. Hosting configuration

The stack fits a typical split: static frontend (Vercel/Netlify/Cloudflare
Pages), API as a Node web service (Render/Railway/Fly), and the AI service as a
Python web service with a persistent disk.

- **API**: Node 20+; start `npm start`; health check `GET /health`. Enable
  WebSocket upgrades (Socket.IO). Use a single instance for staging: rate
  limiting is in-memory per process, and multiple instances would also need
  sticky sessions for Socket.IO.
- **AI service**: Python 3.10; start the uvicorn command above; health check
  `GET /health`. Mount a persistent disk for `chroma_db/`. Keep the service on
  a private/internal URL where the platform supports it.
- **Frontend**: build command `npm ci && npm run build`, output `dist/`,
  configure the SPA rewrite.
- **PostgreSQL**: create a staging database/user, restrict network access to
  the hosting provider's egress addresses (or use private endpoints), and never
  share the production user.

Example start commands only; adapt paths to the host:

```bash
# API
npm start
# AI
python -m uvicorn main:app --host 0.0.0.0 --port $PORT
```

## 5. CORS, proxy, and Socket.IO

- `CORS_ORIGINS` must contain the exact staging frontend origin(s). It is used
  for both REST CORS and the Socket.IO handshake.
- Behind one proxy/load balancer set `TRUST_PROXY=1` so rate limiting sees real
  client IPs. Do not trust more hops than actually exist.
- The host must allow WebSocket upgrades and long-lived connections; serverless
  function platforms are not suitable for the API.
- Socket clients authenticate with the same JWT as the REST API. Expired
  tokens are rejected at handshake and existing sockets are disconnected when
  their token expires (1 hour).

## 6. PostgreSQL staging setup

Create a dedicated PostgreSQL database and role for staging. Set DATABASE_URL in the backend environment. Apply the checked-in Prisma migrations before starting Express. The migration creates the task, notification, and review indexes, the unique normalized email and task/reviewer constraints, and foreign keys. The quota expiry index supports cleanup on agent requests.

For a local rehearsal with a copy of legacy MongoDB data, follow the importer instructions in the backend README. The importer accepts only loopback URLs with dedicated migration database names.

## 7. ChromaDB ingestion and persistence

- `ai-service/chroma_db/` is generated data and is git-ignored. It must exist in
  the deployed AI service, on a persistent volume if the host has ephemeral
  storage.
- Run ingestion once per environment (and after editing `knowledge/*.md`):

  ```bash
  cd ai-service
  set -a; . ./.env; set +a          # or export the variables your host provides
  python rag/ingest.py
  ```

- Ingestion clears stale chunk IDs and keeps the `campusgigs_kb` collection at
  the configured path. Changing `GEMINI_EMBEDDING_MODEL` changes vector
  dimensions, so re-ingest whenever the embedding model changes.
- Snapshot or back up the volume before re-ingesting on a live environment.
- `GET /health` proves only that the process started; it does not prove the
  vector store is populated. Smoke-test `POST /chat` through the API.

## 8. Internal AI authentication

- Set the same `AI_SERVICE_TOKEN` on both services. The API forwards it as
  `X-Internal-Token`; the AI service compares it in constant time.
- With `APP_ENV=production`, the AI service refuses to start without a token.
- Keep the AI service off the public internet where possible; the token is
  defense in depth, not a substitute for network isolation.

## 9. Health checks

| Service | Path | Expected |
| --- | --- | --- |
| API | `GET /health` | `200 {"status":"ok"}`; the server listens only after PostgreSQL connects |
| AI service | `GET /health` | `200 {"status":"ok"}` (does not verify embeddings or Gemini) |
| Frontend | `/` | `200` and the SPA shell |

Use the API health check as the platform readiness probe. It intentionally
does not require the AI service, so an AI outage does not take down the
marketplace.

## 10. Verification

Local automated end-to-end check (disposable local PostgreSQL only; never point
it at staging or production):

```bash
cd backend
npm run test:e2e
```

It boots the real API entrypoint on a throwaway PostgreSQL schema and covers registration, login, task creation, acceptance, submission,
poster confirmation, realtime notifications, persistence, privacy, token expiry,
and pagination limits; the schema is dropped afterwards.

Staging smoke checklist (disposable accounts):

1. Register two accounts and log in.
2. Create a task, browse it from the second account, accept it.
3. Confirm the creator's bell shows the acceptance live and after a reload.
4. Submit the task from the assignee account and confirm the poster's bell shows
   the submission; then confirm it as the poster and check the completion
   notification on the assignee account.
5. Open the task detail while logged out and confirm no emails are exposed.
6. Search for the test task in the AI assistant and check the matching card.
7. Ask for a draft with a title, description, reward, pickup, and drop location. Edit the reward, post the draft once, and check the edited task under **My posted**.
8. Ask the AI assistant a policy question and confirm an answer with sources. Recheck the existing Express `POST /api/ai/chat` policy endpoint with an authenticated test request.
9. Confirm `GET /health` on both services and that the frontend loads deep
   links such as `/login` and `/dashboard`.

## 11. Rollback

1. For a database cutover rollback, stop writes before switching back. Restore the previous MongoDB-backed release and its pre-cutover database snapshot or connection. Preserve the PostgreSQL database and reconcile any writes accepted after cutover before reopening traffic. Keep JWT and service-token secrets consistent.
2. Restore the frontend build to the previous `dist/` artifact.
3. Keep the `chroma_db/` volume across rollbacks; restore its snapshot if the
   knowledge base or embedding model changed.
4. Rolling `JWT_SECRET` signs every user out; rolling `AI_SERVICE_TOKEN`
   requires redeploying both services with the matching value.
5. Do not roll back by resetting or dropping the staging database.
