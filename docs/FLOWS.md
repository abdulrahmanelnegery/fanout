# Flows

## 1. A browser joins the feed

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser (web/)
    participant A as API
    participant W as ws server
    B->>A: GET /ws-token
    A-->>B: 200 {token: "<exp>.<hmac>", expires_in: 60}
    B->>W: WebSocket connect /?token=<exp>.<hmac>
    W->>W: verifyWsToken: two parts, numeric exp, HMAC matches, exp in the future
    alt token is valid
        W-->>B: connection open (added to the authorized set)
    else missing, expired, tampered or wrong secret
        W-->>B: close 4001 "invalid token"
        Note over B: the page does not retry on 4001
    end
```

## 2. An event reaches every open tab

```mermaid
sequenceDiagram
    autonumber
    participant C as Client (browser or service)
    participant A as API
    participant DB as reservation_events
    participant Q as Redis queue
    participant K as queue:work
    participant R as Redis channel
    participant W as ws server
    participant T as Open tabs
    C->>A: POST /events/reservation {type, resource, tenant_id}
    A->>A: StoreReservationEventRequest validates
    alt invalid
        A-->>C: 422 {errors: {field: [...]}}
    else valid
        A->>DB: insert, occurred_at = now
        A->>Q: dispatch BroadcastReservationEvent(payload)
        A-->>C: 201 {stored event}
        K->>Q: take the job
        K->>R: PUBLISH reservation-events payload
        R-->>W: message
        loop every authorized socket that is OPEN
            W->>T: send(payload)
        end
        T->>T: render the row with textContent
    end
```

If the publish fails, the worker retries the job after 5, 15 and 60 seconds,
then marks it failed.

## 3. Connection life on the page

```mermaid
stateDiagram-v2
    [*] --> connecting
    connecting --> error: GET /ws-token failed
    connecting --> open: socket opened
    open --> closed: socket closed
    closed --> connecting: code is not 4001, retry after 2 s
    closed --> [*]: code 4001 (token rejected)
    error --> [*]
```

This matches `connect()` in `web/index.html`: a token error stops, a 4001 close
stops, any other close reconnects after 2 seconds.

## 4. Shutdown of the ws server

```mermaid
flowchart TD
    sig[SIGTERM or SIGINT] --> once{already shutting down?}
    once -- yes --> ignore[ignore]
    once -- no --> stop[stop accepting connections]
    stop --> bye[close every client with 1001]
    bye --> quit[quit Redis, or disconnect if quit fails]
    quit --> exit[exit 0]
```
