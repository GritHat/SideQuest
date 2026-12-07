import { z } from 'zod';
import {
  defineEvent,
  EVENT_TYPE_PATTERN,
  InvalidEventError,
  parseEnvelope,
  readEvent,
  type EventEnvelope,
} from './envelope.js';

const envelope = (overrides: Partial<EventEnvelope> = {}): EventEnvelope => ({
  eventId: '0193a5b0-7c1e-7000-8000-000000000001',
  type: 'quest.attempt.accepted.v1',
  occurredAt: '2026-12-07T10:00:00.000Z',
  producer: 'quest',
  aggregateId: '0193a5b0-7c1e-7000-8000-0000000000aa',
  aggregateVersion: 1,
  payload: { missionId: 'm-1' },
  ...overrides,
});

describe('event type names', () => {
  it.each([
    'quest.attempt.accepted.v1',
    'identity.user.profile-changed.v1',
    'identity.user.status-changed.v12',
  ])('accepts %s', (type) => {
    expect(EVENT_TYPE_PATTERN.test(type)).toBe(true);
  });

  it.each([
    'quest.attempt.accepted', // no version
    'quest.attempt.accepted.v0', // versions start at 1
    'billing.invoice.paid.v1', // unknown producer
    'quest.Attempt.accepted.v1', // lower case only
    'quest.attempt.v1', // missing the fact
    'quest.attempt.accepted.v1.extra',
    'quest.*.accepted.v1', // a NATS wildcard is never a type
  ])('rejects %s', (type) => {
    expect(EVENT_TYPE_PATTERN.test(type)).toBe(false);
  });

  it('defineEvent refuses a badly named type', () => {
    expect(() => defineEvent('quest.attempt.accepted', z.object({}))).toThrow(
      /<service>/,
    );
  });
});

describe('parseEnvelope', () => {
  it('accepts a complete envelope, with or without correlationId', () => {
    expect(parseEnvelope(envelope())).toEqual(envelope());
    expect(
      parseEnvelope(envelope({ correlationId: 'req-1' })).correlationId,
    ).toBe('req-1');
  });

  it.each([
    ['a non-UUID eventId', { eventId: 'abc' }],
    ['a badly named type', { type: 'quest.accepted' }],
    ['a time without offset', { occurredAt: '2026-12-07T10:00:00' }],
    ['an unknown producer', { producer: 'billing' }],
    ['an empty aggregateId', { aggregateId: '' }],
    ['a negative version', { aggregateVersion: -1 }],
    ['a fractional version', { aggregateVersion: 1.5 }],
  ])('rejects %s', (_case, overrides) => {
    expect(() => parseEnvelope({ ...envelope(), ...overrides })).toThrow(
      InvalidEventError,
    );
  });

  it('rejects something that is not an object', () => {
    expect(() => parseEnvelope('hello')).toThrow(InvalidEventError);
    expect(() => parseEnvelope(null)).toThrow(InvalidEventError);
  });
});

describe('readEvent', () => {
  const accepted = defineEvent(
    'quest.attempt.accepted.v1',
    z.object({ missionId: z.string() }),
  );

  it('returns the event with a typed payload', () => {
    const event = readEvent(accepted, envelope());
    expect(event?.payload.missionId).toBe('m-1');
  });

  it('returns undefined for another event type', () => {
    expect(
      readEvent(accepted, envelope({ type: 'quest.attempt.finished.v1' })),
    ).toBeUndefined();
  });

  it('throws when the payload does not match its schema', () => {
    expect(() =>
      readEvent(accepted, envelope({ payload: { missionId: 42 } })),
    ).toThrow(InvalidEventError);
  });
});
