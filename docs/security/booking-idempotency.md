# Booking request replay protection

HustleHub+ uses a per-client idempotency key to prevent duplicate booking records when a request is repeated. This is the second additional Part 3 security control. Booking amounts, ownership and payment outcomes remain server-derived; no real payments are processed.

## Contract

`POST /api/bookings` requires a verified **client** JWT, JSON body containing only `gigId`, and an `Idempotency-Key` HTTP header containing a UUID v4. The key is generated with browser cryptographic randomness and reused for an explicit retry of the same booking attempt. Independent requests use new keys.

```http
POST /api/bookings HTTP/1.1
Authorization: Bearer <client-jwt>
Content-Type: application/json
Idempotency-Key: 123e4567-e89b-42d3-a456-426614174000

{"gigId":"507f1f77bcf86cd799439011"}
```

| Result | HTTP status | Behaviour |
|---|---|---|
| First successful request | `201` | Creates one requested booking with `transaction: null` and `replayed: false` |
| Same client, same key and gig | `200` | Returns the same booking ID and current status with `replayed: true`. Settled bookings include their existing transaction. |
| Same client and key, different gig | `409` | Rejects conflicting key reuse without writing records |
| Missing/malformed key or booking body | `400` | Rejects before database writes |
| Unavailable gig for an unused key | `404` | Does not create a booking |
| Exceeded booking rate limit | `429` | Existing booking limiter still applies to all requests |

A successful replay returns the **original price and ownership snapshot**, even if the gig has been edited or deleted. The API does not expose internal request keys in booking responses. Keys are scoped by authenticated client ID; another client can independently use the same key without accessing the first client's records.

## Database enforcement

`api/models/Booking.js` defines a unique compound index on `{ client: 1, requestKey: 1 }`. The partial filter includes only documents with a string `requestKey`, preserving existing Part 2 bookings without a key. The API waits for the booking and transaction indexes during startup. MongoDB database credentials need permission to create indexes during initial setup.

If two requests compete for one unique index entry, the second request reads the winner and returns its booking or a payload conflict. The title, price, and ownership snapshot comes from the active gig and the authenticated client.

## Completion and cancellation

`PATCH /api/bookings/:id/status` checks both ownership and the current state. The freelancer accepts or declines a request and completes accepted work. The client can withdraw a request. Either participant can cancel before completion once the request has been accepted. A competing update is evaluated against the committed state.

Completing a booking writes the new status, activity event, and matching simulated transaction in one MongoDB transaction. The `Transaction.booking` unique index enforces one payment per booking. A payment write failure leaves the booking accepted. Retrying completion returns the existing payment. Earlier confirmed bookings retain their transactions.

## Frontend behaviour

`BookGigAction.jsx` keeps the generated key in a component ref for a single booking attempt. A user-triggered retry after a definite API rejection retains the key. Cancelling a pending confirmation begins a new attempt with a fresh key. An ambiguous network failure does **not** trigger an automatic retry: the UI instructs the client to inspect **My bookings** before trying again. Navigation or a tab reload may lose the component key; checking history is therefore necessary before initiating another purchase.

`client/src/services/api.js` restricts `Idempotency-Key` to `POST /api/bookings`. `api/index.js` allows that header in browser CORS preflights. API rate limiting and JWT/role checks continue to run before booking validation.

## Verification

The API tests cover client-scoped keys, races, legacy replay, and simulated transaction failures. The Docker smoke test exercises both participants, concurrent completion, and income against a replica set. The browser suite follows a request from the marketplace through acceptance and completion, then verifies the client can see the result.

## References

- [Mongoose — Indexes](https://mongoosejs.com/docs/production/indexes.html)
- [Mongoose — Model.createIndexes](https://mongoosejs.com/docs/api/model.html#Model.createIndexes())
- [MongoDB — Create an index](https://www.mongodb.com/docs/manual/core/indexes/create-index/)
- [MDN — Crypto.getRandomValues](https://developer.mozilla.org/en-US/docs/Web/API/Crypto/getRandomValues)
