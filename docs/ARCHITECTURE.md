# Architecture

fanout is three small services with one contract between them: the JSON
payload of a reservation event. Each service owns one job.

| Service | Folder | Owns |
|---|---|---|
| API | `api/` (Laravel 11, PHP 8.4) | validating and storing events, issuing WebSocket tokens, publishing to Redis |
| Fan-out server | `ws/` (Node 20, TypeScript) | checking tokens, holding browser connections, forwarding every Redis message |
| Demo page | `web/` (static HTML) | showing the live feed and posting test events |

## Components

```mermaid
flowchart LR
    subgraph browser[Browser]
        page[web/index.html]
    end
    subgraph api[API · Laravel]
        ctrl[ReservationEventController]
        tok[WsTokenController]
        job[[BroadcastReservationEvent<br/>queued job]]
        db[(reservation_events)]
    end
    worker[queue:work]
    redis{{Redis<br/>channel reservation-events}}
    subgraph ws[ws · Node]
        bridge[createBridge]
        verify[verifyWsToken]
    end

    page -- POST /events/reservation --> ctrl
    ctrl --> db
    ctrl -- dispatch --> job
    page -- GET /ws-token --> tok
    worker -- runs --> job
    job -- PUBLISH --> redis
    redis -- message --> bridge
    page -- "connect ?token=…" --> bridge
    bridge --> verify
    bridge -- "send(JSON)" --> page
```

The API and the fan-out server never call each other. They share two things
only: the Redis channel name and the token secret (`WS_TOKEN_SECRET`).

## Inside each service

### API (`api/app`)

| Class | Role |
|---|---|
| `Http/Requests/StoreReservationEventRequest` | validation rules: `type` in created, updated, cancelled; `resource` up to 255 chars; `tenant_id` ≥ 1 |
| `Http/Controllers/ReservationEventController` | stores the event, dispatches the job, answers 201 |
| `Http/Controllers/WsTokenController` | answers `{token, expires_in}` |
| `Support/ReservationEventPayload` | the wire contract, built once from the model |
| `Jobs/BroadcastReservationEvent` | publishes the payload; 3 tries, back-off 5, 15, 60 s |
| `Support/WsToken` | issues and checks `<exp>.<hmac-sha256(exp)>` |
| `Providers/AppServiceProvider` | builds one `WsToken` from config |

### Fan-out server (`ws/src`)

| File | Role |
|---|---|
| `types.ts` | the small interfaces the bridge depends on: `ClientSocket`, `SocketServer`, `ChannelSubscriber`, `Logger` |
| `bridge.ts` | `createBridge`: accepts or rejects connections, forwards messages to open, authorized sockets |
| `token.ts` | `verifyWsToken`, byte-compatible with the PHP `WsToken` |
| `config.ts` | reads and checks `WS_PORT`, `REDIS_URL`, `REDIS_CHANNEL`, `WS_TOKEN_SECRET` |
| `logger.ts` | one JSON line per log entry |
| `index.ts` | the only file that touches the real `ws` and `ioredis`; wires them and handles SIGTERM |

## Design patterns, and why they are here

| Pattern | Where | Why |
|---|---|---|
| Publish–subscribe | Redis channel between `api/` and `ws/` | the API does not know how many browsers, or how many ws servers, are listening |
| Queued command | `BroadcastReservationEvent` | a slow or down Redis does not slow the HTTP request; failed publishes retry |
| Value object | `ReservationEventPayload` | one definition of the wire format; the job never loads Eloquent |
| Ports and adapters | `ws/src/types.ts` vs `index.ts` | the bridge depends on four small interfaces, so tests use plain fakes and only `index.ts` knows the libraries |
| Factory functions with dependency injection | `createBridge`, `createLogger`, `loadConfig(env)` | every dependency is passed in, nothing is global, so each piece is tested alone |
| Form request | `StoreReservationEventRequest` | validation stays out of the controller |
| Singleton service | `WsToken` in the container | one configured signer, checked once at boot |

## Data model

The API stores every event it accepts. Laravel's default `users`, `cache` and
`jobs` tables also exist but no code here uses them; the queue runs on Redis.

```mermaid
erDiagram
    reservation_events {
        bigint id PK
        string type "created | updated | cancelled"
        string resource "for example reservations/42"
        bigint tenant_id "indexed with occurred_at"
        timestamp occurred_at
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at "soft delete"
    }
```

## The wire contract

Identical in Redis and in the browser:

```json
{ "id": "1", "type": "created", "resource": "reservations/42", "at": "2026-09-02T12:00:00+00:00", "tenant_id": 1 }
```

Changing it means changing `ReservationEventPayload`, its test, and the page.

## Known limits

- Every authorized browser receives every event, from every tenant. `tenant_id`
  is in the payload but the server does not filter on it yet.
- `POST /events/reservation` and `GET /ws-token` have no authentication; anyone
  who can reach the API can post events and get a token. Fine for a demo,
  not for production.
- A browser that misses messages while disconnected does not get them back;
  Redis pub/sub keeps no history.
