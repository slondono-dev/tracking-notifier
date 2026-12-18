# tracking-notifier

Multi-tenant microservice that receives status changes for shipping waybills, stores each client's history and notifies their system through a webhook, with retries.

![CI](https://github.com/slondono-dev/tracking-notifier/actions/workflows/ci.yml/badge.svg)

Spanish Version: [README.md](README.md)

## What it does

- Records status events for a waybill (`CREADA`, `EN_RUTA`, `ENTREGADA`, `DEVUELTA`) per tenant.
- It is idempotent: if the same `eventId` arrives twice, it is stored once and notified once.
- Rejects events for waybills that are already in a final status (`ENTREGADA` or `DEVUELTA`).
- Returns the current status and the waybill's history in chronological order.
- Isolates tenants: a client can never see or change another client's data.
- Notifies every accepted event to the tenant's webhook in the background. It waits at most 5 seconds for a response, retries with increasingly longer waits and makes at most 5 attempts. After that, the notification is marked `FAILED` and can be queried.

## Stack

Node.js 22, TypeScript, Express 5, PostgreSQL 16, `pg` with hand-written SQL (no ORM), zod for validation, pino for JSON logs, OpenTelemetry for tracing, vitest and testcontainers for testing.

## How to run it

Use Docker Desktop or any Docker engine and then run:

```bash
docker compose up --build
```

This starts three services:

| Service | Address | Description |
|---|---|---|
| `app` | http://localhost:3000 | The service |
| `postgres` | localhost:5432 | The database (starts with all tables created) |
| `webhook-mock` | http://localhost:4000 | A test webhook |

The test webhook responds differently depending on the path, so you can see each delivery case:

| URL | What it does |
|---|---|
| `http://webhook-mock:4000/hook` | Always responds 200 |
| `http://webhook-mock:4000/flaky` | Fails the first two times for each event, then responds 200 |
| `http://webhook-mock:4000/fail` | Always responds 500 |
| `http://webhook-mock:4000/slow` | Responds after 10 seconds |

### Try it

```bash
# 1. Configure the tenant's webhook
curl -X PUT http://localhost:3000/webhook \
  -H "X-Tenant-Id: tenant-a" -H "Content-Type: application/json" \
  -d '{"url":"http://webhook-mock:4000/flaky"}'

# 2. Register an event
curl -X POST http://localhost:3000/shipments/GUIA-001/events \
  -H "X-Tenant-Id: tenant-a" -H "Content-Type: application/json" \
  -d '{"eventId":"11111111-1111-4111-8111-111111111111","estado":"CREADA","fechaEvento":"2026-01-10T10:00:00Z","observacion":"Recibido en bodega"}'

# 3. Get the history
curl http://localhost:3000/shipments/GUIA-001 -H "X-Tenant-Id: tenant-a"

# 4. See the notification and what the test webhook received
curl http://localhost:3000/notifications -H "X-Tenant-Id: tenant-a"
docker compose logs webhook-mock
```

With `/flaky`, the logs show three calls for the same event (500, 500, 200) and the notification ends up `DELIVERED` after 3 attempts.

On Windows PowerShell, use `Invoke-RestMethod` instead of `curl`, for example:

```powershell
Invoke-RestMethod -Method Put -Uri http://localhost:3000/webhook -Headers @{'X-Tenant-Id'='tenant-a'} -ContentType 'application/json' -Body '{"url":"http://webhook-mock:4000/flaky"}'
```

## How to run the tests

You need Node.js 22.24 and Docker running, because the integration tests start a real PostgreSQL instance with testcontainers.

```bash
npm ci
npm test
```

The CI pipeline runs all of them on every push to main.

## API

Every request except `/health` and `/metrics` requires the `X-Tenant-Id` header. The full contract is in [docs/openapi.yaml](docs/openapi.yaml).

| Method and path | Purpose | Responses |
|---|---|---|
| `POST /shipments/{trackingNumber}/events` | Register an event | 201 new, 200 duplicate, 400, 409, 413, 415, 422 |
| `GET /shipments/{trackingNumber}` | Current status and history | 200, 404 |
| `PUT /webhook` | Save the tenant's webhook URL | 200, 400, 413, 415 |
| `GET /webhook` | Get the tenant's webhook URL | 200, 404 |
| `GET /notifications?status=FAILED` | List notifications, with an optional status filter | 200, 400 |
| `GET /health` | Check whether the service is alive | 200 |
| `GET /metrics` | Number of notifications per status (Prometheus format) | 200 |

All errors have the same shape:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "The request is not valid", "details": [] } }
```

Codes: `VALIDATION_ERROR`, `INVALID_JSON`, `INVALID_TENANT` (400), `SHIPMENT_NOT_FOUND`, `WEBHOOK_NOT_CONFIGURED`, `NOT_FOUND` (404), `INVALID_TRANSITION`, `EVENT_CONFLICT`, `LATE_FINAL_EVENT` (409), `PAYLOAD_TOO_LARGE` (413), `UNSUPPORTED_MEDIA_TYPE` (415), `EVENT_IN_FUTURE` (422), `INTERNAL_ERROR` (500).

## Configuration

Everything is configured through environment variables; examples are in `.env.sample`.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `DATABASE_URL` | (required) | PostgreSQL connection string |
| `LOG_LEVEL` | info | debug, info, warn, error or silent |
| `WEBHOOK_TIMEOUT_MS` | 5000 | Maximum time to wait for the webhook's response |
| `WEBHOOK_MAX_ATTEMPTS` | 5 | Attempts before marking `FAILED` |
| `WEBHOOK_BASE_DELAY_MS` | 1000 | Wait after the first failure; doubles on each attempt |
| `WEBHOOK_MAX_DELAY_MS` | 60000 | Maximum wait |
| `WORKER_POLL_INTERVAL_MS` | 1000 | How often the worker looks for pending notifications |
| `WEBHOOK_SIGNING_SECRET` | (optional) | If set (16 characters or more), webhooks are signed with HMAC |
| `WORKER_CONCURRENCY` | 5 | How many webhooks are sent at the same time |
| `TRACING_ENABLED` | false | If true, prints the OpenTelemetry traces to the console |

## Architecture

Hexagonal architecture.

```
src/
  domain/           Business rules
                    shipment, shipment-status, tracking-event, retry-policy, errors
  application/
    ports/          Interfaces the application needs: repositories, unit of work, clock, webhook sender
    use-cases/      register-event, get-shipment-history, configure-webhook, get-webhook,
                    list-notifications, process-pending-notification
  infrastructure/   Adapters, the only layer that knows about Express, PostgreSQL and HTTP
    http/           Routes, validation schemas and a single error handler
    postgres/       Pool, migrations, repositories, unit of work (transactions) and metrics
    webhook/        HTTP delivery and HMAC signing
    worker/         Background loop that delivers notifications
    tracing.ts      OpenTelemetry: one trace per HTTP request and per webhook delivery
  main.ts           Composition root: creates the adapters and wires them to the use cases
migrations/         SQL schema
```

### How an event flows

1. `POST /shipments/{trackingNumber}/events` is validated and mapped to the domain model.
2. The `RegisterEvent` use case opens a transaction and, inside it: locks the waybill, checks idempotency, asks the domain whether the transition is valid, saves the waybill and the event, and inserts a `PENDING` row in the `notification` table.
3. The transaction is committed and the API responds quickly.
4. The worker picks up pending notifications, calls the tenant's webhook and stores the result: `DELIVERED`, a retry scheduled for later, or `FAILED` after the last attempt.

Because the event and its notification are saved in the same transaction (outbox), an accepted event never loses its notification and a rejected event never creates one.

The data model is in [docs/database.dbml](docs/database.dbml).

## Decisions

- **Transactional outbox in PostgreSQL instead of a message broker.**
- **Idempotency in two layers.** The use case checks the `eventId` first, and the `UNIQUE (tenant_id, event_id)` constraint is the safety net.
- **A waybill is processed one request at a time.** A PostgreSQL advisory lock on tenant plus waybill number queues concurrent events for the same waybill; this matters especially when the waybill does not exist yet.
- **Delivery is "at least once".** If the receiver processes the webhook but its response is lost, it will receive it again. Every webhook carries the `X-Event-Id` header so the receiver can ignore duplicates.
- **Tenant isolation in every query.** The tenant comes only from the `X-Tenant-Id` header and every SQL query filters by it. A waybill belonging to another tenant returns 404, not 403, so its existence is not revealed.
- **Hand-written SQL, no ORM.** The important queries stay explicit so they can be reviewed carefully.
- **The retry policy is a pure domain function**, configured through environment variables.
- **Logs never include the request body.** `observacion` is free text and may contain personal data. Logs include method, path, status, duration and tenant.
- **Code in English, public contract in Spanish.** I kept the Spanish field names from the assignment's examples, but the code, comments and tests are in English.

## Assumptions

Things the assignment left open, so I decided them:

- **Allowed transitions.** `CREADA` can move to `EN_RUTA`, `ENTREGADA` or `DEVUELTA`. `EN_RUTA` can repeat (there can be multiple notifications) or move to `ENTREGADA` or `DEVUELTA`. A waybill never goes back to `CREADA`, and `ENTREGADA` and `DEVUELTA` are final. Skipping `EN_RUTA` is allowed because there may be deliveries without a scan that happen very quickly; I decided not to require an `EN_RUTA` event, since that would block `ENTREGADA`.
- **The first event creates the waybill**, whatever its status; even if the first one is `EN_RUTA`, it still creates it.
- **Out-of-order events.** An event dated earlier than the latest one is stored in the history and notified, but it does not change the current status. If that late event is `ENTREGADA` or `DEVUELTA`, it is rejected with 409 `LATE_FINAL_EVENT`, because the history would show the waybill moving after a final status. If the waybill is already in a final status, any new event is rejected. An event dated in the future (more than 5 minutes) is rejected with 422 `EVENT_IN_FUTURE`.
- **Same `eventId` with different data** returns 409 `EVENT_CONFLICT` instead of ignoring the difference, which is useful for debugging.
- **Any non-2xx response, network error or timeout counts as a failed attempt.**
- **The tenant is taken as-is from the header.** I assume the tenant has already been authenticated securely by another microservice.

## What I would do with more time

- Authentication and authorization: a separate microservice to authenticate the tenant.
- A signing secret per tenant instead of a single one for the whole service, with rotation, so each tenant has its own security and one compromised tenant does not make the whole microservice vulnerable.
- An endpoint to manually retry `FAILED` notifications, so a control panel could show failures in real time and allow reviewing logs.
- Pagination for the history and the notification list, for example 50 events per page, to avoid overloading the CPU; with 1,000,000 events it would currently return all of them.
- More metrics such as delivery latency and attempts per delivery; also, when there are several `EN_RUTA` events, they could be used to analyze reprocessing.
- Per-tenant rate limiting to prevent DDoS, and a retention policy for old notifications so the database doesn't fill up too quickly and backups can be done in segments.

## AI tools

I used GitHub Copilot throughout the assignment as a programming assistant to complete code and suggest syntax. It helped me understand, write and explain the code and translate everything into English; I also relied on Google Translate, since some words are still hard for me. (I strongly believe that working entirely in English is necessary to scale a project and enable collaboration regardless of country.)