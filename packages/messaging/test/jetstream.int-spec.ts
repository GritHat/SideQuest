import { randomUUID } from 'node:crypto';
import { inject } from 'vitest';
import {
  connectNats,
  consumeEvents,
  ensureStream,
  jetstream,
  jetstreamManager,
  JetStreamPublisher,
  streamName,
  type EventEnvelope,
  type JetStreamClient,
  type JetStreamManager,
} from '../src/index.js';

type Connection = Awaited<ReturnType<typeof connectNats>>;

let nc: Connection;
let js: JetStreamClient;
let jsm: JetStreamManager;

beforeAll(async () => {
  nc = await connectNats(inject('nats'));
  js = jetstream(nc);
  jsm = await jetstreamManager(nc);
  await ensureStream(jsm, 'quest');
});

afterAll(async () => {
  await nc?.drain();
});

let version = 0;
const event = (fact = 'accepted'): EventEnvelope => ({
  eventId: randomUUID(),
  type: `quest.attempt.${fact}.v1`,
  occurredAt: new Date().toISOString(),
  producer: 'quest',
  aggregateId: randomUUID(),
  aggregateVersion: ++version,
  payload: { n: version },
});

/** Resolves when `predicate` holds, polling briefly (no fixed sleeps). */
async function eventually(
  predicate: () => boolean,
  timeoutMs = 10_000,
): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('condition not met in time');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const durable = () => `test-${randomUUID().slice(0, 8)}`;

describe('JetStream stream and publisher', () => {
  it('ensureStream can run again on an existing stream', async () => {
    await ensureStream(jsm, 'quest');
    const info = await jsm.streams.info(streamName('quest'));
    expect(info.config.subjects).toEqual(['quest.>']);
  });

  it('stores an event once even if it is published twice (relay crash before markPublished)', async () => {
    const publisher = new JetStreamPublisher(js);
    const fact = `dedup${randomUUID().slice(0, 4).replace(/\d/g, 'x')}`;
    const e = event(fact);
    await publisher.publish(e);
    await publisher.publish(e);

    const info = await jsm.streams.info(streamName('quest'), {
      subjects_filter: e.type,
    });
    expect(info.state.subjects?.[e.type]).toBe(1);
  });
});

describe('consumeEvents', () => {
  it('delivers events in order and retries an event whose handler failed', async () => {
    const fact = `order${randomUUID().slice(0, 4).replace(/\d/g, 'x')}`;
    const events = [event(fact), event(fact), event(fact)];
    const seen: string[] = [];
    let failuresLeft = 1;
    const errors: unknown[] = [];

    const stop = await consumeEvents(js, jsm, {
      producer: 'quest',
      durable: durable(),
      types: [`quest.attempt.${fact}.v1`],
      retryDelayMs: 50,
      onError: (error) => errors.push(error),
      handler: async (e) => {
        if (e.eventId === events[1].eventId && failuresLeft-- > 0) {
          throw new Error('temporary failure');
        }
        seen.push(e.eventId);
      },
    });
    const publisher = new JetStreamPublisher(js);
    for (const e of events) {
      await publisher.publish(e);
    }

    await eventually(() => seen.length === 3);
    await stop();
    expect(errors).toHaveLength(1);
    expect(new Set(seen)).toEqual(new Set(events.map((e) => e.eventId)));
    expect(seen[0]).toBe(events[0].eventId);
  });

  it('a durable consumer resumes after a restart without repeating acknowledged events', async () => {
    const fact = `resume${randomUUID().slice(0, 4).replace(/\d/g, 'x')}`;
    const name = durable();
    const types = [`quest.attempt.${fact}.v1`];
    const seen: string[] = [];
    const handler = async (e: EventEnvelope) => {
      seen.push(e.eventId);
    };
    const publisher = new JetStreamPublisher(js);
    const first = event(fact);
    const second = event(fact);

    let stop = await consumeEvents(js, jsm, {
      producer: 'quest',
      durable: name,
      types,
      handler,
    });
    await publisher.publish(first);
    await eventually(() => seen.length === 1);
    await stop();

    await publisher.publish(second); // published while the consumer is down
    stop = await consumeEvents(js, jsm, {
      producer: 'quest',
      durable: name,
      types,
      handler,
    });
    await eventually(() => seen.length === 2);
    await stop();

    expect(seen).toEqual([first.eventId, second.eventId]);
  });

  it('drops a message that is not a valid envelope and goes on with the next one', async () => {
    const fact = `poison${randomUUID().slice(0, 4).replace(/\d/g, 'x')}`;
    const type = `quest.attempt.${fact}.v1`;
    const seen: string[] = [];
    const errors: unknown[] = [];

    const stop = await consumeEvents(js, jsm, {
      producer: 'quest',
      durable: durable(),
      types: [type],
      onError: (error) => errors.push(error),
      handler: async (e) => {
        seen.push(e.eventId);
      },
    });
    await js.publish(type, '{"not":"an envelope"}');
    const good = event(fact);
    await new JetStreamPublisher(js).publish(good);

    await eventually(() => seen.length === 1);
    await stop();
    expect(seen).toEqual([good.eventId]);
    expect(errors).toHaveLength(1);
  });
});
