# User stories

Each story lists what has to be true for it to count as done, and the test that
checks it. "e2e" means the end-to-end workflow (`.github/workflows/e2e.yml`,
script `tools/screenshots/run.mjs`), which runs the real stack in CI.

## US-1 · See new events without refreshing

As someone watching reservations, I want new events to appear on my screen as
they happen, so I don't have to reload the page.

- Given two open tabs, when an event is posted, then it appears at the top of
  the list in both tabs. *(e2e: "three events posted from tab 1 reached both tabs")*
- Every connected, authorized socket gets the message once.
  *(ws: `fans a channel message out to every authorized socket`)*
- A tab that closed stops receiving. *(ws: `stops delivering to a socket after it closes`)*
- A socket that is still connecting or already closing is skipped.
  *(ws: `skips sockets that are not in the OPEN state`)*

## US-2 · Record a reservation event

As a backend service, I want to post an event and get it stored, so there is a
record even if no browser is listening.

- `POST /events/reservation` with `type`, `resource`, `tenant_id` answers **201**
  with the stored event. *(api: `persists the event and dispatches the broadcast job`, e2e)*
- `type` must be one of created, updated, cancelled; otherwise **422** and
  nothing is queued. *(api: `rejects an unknown event type`)*
- `resource` and `tenant_id` are required. *(api: `requires resource and tenant_id`, e2e)*

## US-3 · Publishing never slows the request

As the API, I want the Redis publish to happen outside the HTTP request, so a
slow Redis does not slow every POST.

- The POST only dispatches `BroadcastReservationEvent`; a worker publishes it.
  *(api: `persists the event and dispatches the broadcast job`)*
- The job publishes the exact payload on `reservation-events`.
  *(api: `publishes the exact payload to the reservation-events channel`)*
- A failed publish is retried 3 times, after 5, 15 and 60 seconds. *(job settings)*

## US-4 · Only browsers with a valid token connect

As the owner of the feed, I want the ws server to accept only browsers that got
a fresh token from the API, without sharing a session between the two services.

- `GET /ws-token` returns a token the ws server accepts, valid for 60 seconds.
  *(api: `issues a token the ws server will accept`, e2e)*
- A missing, expired, tampered or wrongly signed token is closed with code
  **4001** and never receives a message.
  *(ws: `rejects a bad token with close code 4001…`, `rejects a connection that omits the token`;
  api and ws token tests; e2e)*
- The API refuses to start signing without a secret.
  *(api: `refuses to construct without a secret`)*

## US-5 · Hostile text stays text

As a viewer, I want an event's text shown as text, so a crafted `resource`
cannot run code in my browser.

- An event whose `resource` holds HTML is displayed literally, and no element
  or script from it is created. *(e2e: "an HTML payload in `resource` is rendered as text")*

## Not built yet

- Filtering events per tenant on the ws server.
- Authentication on the two API endpoints.
- Replaying events a browser missed while it was disconnected.
