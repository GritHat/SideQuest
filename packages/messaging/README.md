# @sidequest/messaging

Event protocol shared by the services (manifesto §3, §8): **no domain logic**, only how events are wrapped, published and consumed over NATS JetStream.

| Export | What it does |
|---|---|
| `eventEnvelopeSchema`, `parseEnvelope` | The envelope of every event: `eventId` (UUIDv7), `type`, `occurredAt`, `producer`, `aggregateId`, `aggregateVersion`, `correlationId?`, `payload` |
| `defineEvent`, `readEvent` | A versioned event type (`<service>.<aggregate>.<fact>.v<N>`) with the zod schema of its payload, and a typed, checked read of it |
| `OutboxStore`, `OutboxRelay` | Publishes what the service wrote to its outbox table, at least once and in order; marks an event as published only after JetStream stored it |
| `ensureStream`, `JetStreamPublisher` | One stream per producer (`quest.>` in `QUEST`); `eventId` is the message id, so JetStream drops a dupliCATe within 2 minutes |
| `consumeEvents` | A durable pull consumer: ack after the handler succeeds, redelivery after `retryDelayMs` if it throws, `term` for a message that is not a valid envelope |
| `connectNats`, `jetstream`, `jetstreamManager` | Re-exported from `@nats-io/transport-node` and `@nats-io/jetstream` |

## In a service

- **Producer:** in the same Prisma transaction as the change, insert the envelope into the `outbox` table; implement `OutboxStore` on that table and run `new OutboxRelay(store, new JetStreamPublisher(js), { now }).start(intervalMs, onError)` at startup.
- **Consumer:** `consumeEvents(js, jsm, { producer, durable, types, handler })`. Delivery is **at least once**, so the handler must be idempotent: record `eventId` in the service's `inbox` table in the same transaction as its effects, and skip events already there.
- Event types and payload schemas belong to the producer's contract (`defineEvent` in `packages/contracts`), never to this package.

## Tests

```bash
pnpm test                 # unit: envelope, relay, message handling
pnpm test:integration     # NATS with JetStream via Testcontainers (Docker), or TEST_NATS_URL=nats://localhost:4222
```
