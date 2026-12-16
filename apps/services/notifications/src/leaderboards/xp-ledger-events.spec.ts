import { InvalidEventError, type EventEnvelope } from '@sidequest/messaging';

import { ledgerEntryFor } from './xp-ledger-events.js';

const ids = {
  event: '0193a7c0-0000-7000-8000-0000000000ff',
  attempt: '0193a7c0-0000-7000-8000-000000000001',
  mission: '0193a7c0-0000-7000-8000-000000000002',
  explorer: '0193a7c0-0000-7000-8000-000000000003',
  author: '0193a7c0-0000-7000-8000-000000000004',
};
const at = '2026-12-15T10:00:00.000Z';

const envelope = (type: string, payload: unknown): EventEnvelope => ({
  eventId: ids.event,
  type,
  occurredAt: at,
  producer: 'quest',
  aggregateId: ids.attempt,
  aggregateVersion: 1,
  payload,
});

const finished = (outcome: string, xp: number) =>
  envelope('quest.attempt.finished.v1', {
    attemptId: ids.attempt,
    missionId: ids.mission,
    missionTitle: 'Torino by night',
    explorerId: ids.explorer,
    authorId: ids.author,
    outcome,
    category: 'Urbana',
    mode: 'ORDINARY',
    xp,
    durationMs: 60_000,
    finishedAt: at,
  });

const invalidated = (revokedXp: number) =>
  envelope('quest.attempt.invalidated.v1', {
    attemptId: ids.attempt,
    missionId: ids.mission,
    explorerId: ids.explorer,
    revokedXp,
    reason: 'Duplicate mission',
    invalidatedAt: at,
  });

describe('ledgerEntryFor', () => {
  it('credits xp and 1 mission on SUCCEEDED attempt (RD-10)', () => {
    expect(ledgerEntryFor(finished('SUCCEEDED', 150))).toEqual({
      kind: 'CREDIT',
      eventId: ids.event,
      userId: ids.explorer,
      attemptId: ids.attempt,
      missionId: ids.mission,
      xpDelta: 150,
      missionsDelta: 1,
      occurredAt: new Date(at),
    });
  });

  it.each(['ABANDONED', 'EXPIRED'])(
    'ignores %s attempts (A-05: no XP, no completed mission)',
    (outcome) => {
      expect(ledgerEntryFor(finished(outcome, 0))).toBeNull();
    },
  );

  it('appends a negative compensation row when invalidation revokes XP (RD-09)', () => {
    expect(ledgerEntryFor(invalidated(150))).toEqual({
      kind: 'COMPENSATION',
      eventId: ids.event,
      userId: ids.explorer,
      attemptId: ids.attempt,
      missionId: ids.mission,
      xpDelta: -150,
      missionsDelta: -1,
      occurredAt: new Date(at),
    });
  });

  it('ignores invalidations with revokedXp = 0', () => {
    expect(ledgerEntryFor(invalidated(0))).toBeNull();
  });

  it('ignores unrelated quest events', () => {
    expect(
      ledgerEntryFor(
        envelope('quest.attempt.accepted.v1', {
          attemptId: ids.attempt,
          missionId: ids.mission,
          missionTitle: 'Torino by night',
          explorerId: ids.explorer,
          authorId: ids.author,
          acceptedAt: at,
          deadline: null,
        }),
      ),
    ).toBeNull();
  });

  it('throws InvalidEventError when the payload breaks its contract', () => {
    expect(() => ledgerEntryFor(finished('SUCCEEDED', 0))).toThrow(
      InvalidEventError,
    );
  });
});
