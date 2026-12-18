// Event protocol only (manifesto §8): envelope, outbox relay, JetStream consumer.
// No domain logic: event types and payload schemas belong to the services/contracts.
export * from './envelope.js';
export * from './outbox-relay.js';
export * from './jetstream.js';
export { connect as connectNats } from '@nats-io/transport-node';
export { jetstream, jetstreamManager } from '@nats-io/jetstream';
export type { JetStreamClient, JetStreamManager } from '@nats-io/jetstream';
