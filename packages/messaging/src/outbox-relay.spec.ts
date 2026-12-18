import type { EventEnvelope } from './envelope.js';
import {
  OutboxRelay,
  type EventPublisher,
  type OutboxStore,
} from './outbox-relay.js';

const NOW = new Date('2026-12-07T10:00:00.000Z');

const event = (n: number): EventEnvelope => ({
  eventId: `0193a5b0-7c1e-7000-8000-00000000000${n}`,
  type: 'quest.attempt.accepted.v1',
  occurredAt: NOW.toISOString(),
  producer: 'quest',
  aggregateId: 'a-1',
  aggregateVersion: n,
  payload: {},
});

/** An in-memory outbox: `pending` returns unpublished events in insertion order. */
class FakeOutbox implements OutboxStore {
  readonly published = new Map<string, Date>();
  constructor(readonly events: EventEnvelope[]) {}
  async pending(limit: number) {
    return this.events
      .filter((e) => !this.published.has(e.eventId))
      .slice(0, limit);
  }
  async markPublished(ids: readonly string[], at: Date) {
    ids.forEach((id) => this.published.set(id, at));
  }
}

class FakePublisher implements EventPublisher {
  readonly sent: string[] = [];
  failOn?: string;
  async publish(e: EventEnvelope) {
    if (e.eventId === this.failOn) {
      throw new Error('broker unavailable');
    }
    this.sent.push(e.eventId);
  }
}

describe('OutboxRelay.relayOnce', () => {
  it('publishes pending events in order and marks them published', async () => {
    const outbox = new FakeOutbox([event(1), event(2), event(3)]);
    const publisher = new FakePublisher();
    const relay = new OutboxRelay(outbox, publisher, { now: () => NOW });

    expect(await relay.relayOnce()).toBe(3);
    expect(publisher.sent).toEqual(
      [event(1), event(2), event(3)].map((e) => e.eventId),
    );
    expect([...outbox.published.values()]).toEqual([NOW, NOW, NOW]);
    expect(await relay.relayOnce()).toBe(0);
  });

  it('reads at most batchSize events per round', async () => {
    const outbox = new FakeOutbox([event(1), event(2), event(3)]);
    const relay = new OutboxRelay(outbox, new FakePublisher(), {
      now: () => NOW,
      batchSize: 2,
    });

    expect(await relay.relayOnce()).toBe(2);
    expect(await relay.relayOnce()).toBe(1);
  });

  it('stops at the first failure, keeps what was sent, and resumes from the failed event', async () => {
    const outbox = new FakeOutbox([event(1), event(2), event(3)]);
    const publisher = new FakePublisher();
    publisher.failOn = event(2).eventId;
    const relay = new OutboxRelay(outbox, publisher, { now: () => NOW });

    await expect(relay.relayOnce()).rejects.toThrow('broker unavailable');
    expect([...outbox.published.keys()]).toEqual([event(1).eventId]);
    expect(publisher.sent).not.toContain(event(3).eventId); // never overtakes event 2

    publisher.failOn = undefined;
    expect(await relay.relayOnce()).toBe(2);
    expect(publisher.sent).toEqual(
      [event(1), event(2), event(3)].map((e) => e.eventId),
    );
  });
});

describe('OutboxRelay.start', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('polls every interval, reports errors and keeps going', async () => {
    const outbox = new FakeOutbox([event(1)]);
    const publisher = new FakePublisher();
    publisher.failOn = event(1).eventId;
    const errors: unknown[] = [];
    const stop = new OutboxRelay(outbox, publisher, { now: () => NOW }).start(
      1_000,
      (e) => errors.push(e),
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toHaveLength(1);

    publisher.failOn = undefined;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(publisher.sent).toEqual([event(1).eventId]);

    outbox.events.push(event(2));
    await stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(publisher.sent).toEqual([event(1).eventId]); // stopped: event 2 stays pending
  });
});
