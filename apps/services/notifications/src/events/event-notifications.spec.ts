import { InvalidEventError, type EventEnvelope } from '@sidequest/messaging';

import { NOTIFICATION_TYPES, notificationsFor } from './event-notifications.js';

const ids = {
  attempt: '0193a7c0-0000-7000-8000-000000000001',
  mission: '0193a7c0-0000-7000-8000-000000000002',
  explorer: '0193a7c0-0000-7000-8000-000000000003',
  author: '0193a7c0-0000-7000-8000-000000000004',
  evidence: '0193a7c0-0000-7000-8000-000000000005',
  objective: '0193a7c0-0000-7000-8000-000000000006',
};
const at = '2026-12-12T10:00:00.000Z';
const missionTitle = 'Torino by night';

const envelope = (type: string, payload: unknown): EventEnvelope => ({
  eventId: '0193a7c0-0000-7000-8000-0000000000ff',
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
    missionTitle,
    explorerId: ids.explorer,
    authorId: ids.author,
    outcome,
    category: 'Urbana',
    mode: 'ORDINARY',
    xp,
    durationMs: 60_000,
    finishedAt: at,
  });

describe('notificationsFor', () => {
  it('tells the author that their mission was accepted (UC-04.1 step 6)', () => {
    const drafts = notificationsFor(
      envelope('quest.attempt.accepted.v1', {
        attemptId: ids.attempt,
        missionId: ids.mission,
        missionTitle,
        explorerId: ids.explorer,
        authorId: ids.author,
        acceptedAt: at,
        deadline: null,
      }),
    );
    expect(drafts).toEqual([
      {
        recipientId: ids.author,
        type: NOTIFICATION_TYPES.attemptAccepted,
        payload: {
          attemptId: ids.attempt,
          missionId: ids.mission,
          missionTitle,
          explorerId: ids.explorer,
          acceptedAt: at,
        },
      },
    ]);
  });

  it.each([
    ['SUCCEEDED', 120, NOTIFICATION_TYPES.attemptSucceeded],
    ['EXPIRED', 0, NOTIFICATION_TYPES.attemptExpired],
  ])('tells the explorer the outcome %s', (outcome, xp, type) => {
    expect(notificationsFor(finished(outcome, xp))).toEqual([
      {
        recipientId: ids.explorer,
        type,
        payload: {
          attemptId: ids.attempt,
          missionId: ids.mission,
          missionTitle,
          xp,
          finishedAt: at,
        },
      },
    ]);
  });

  it('tells the author, not the explorer, about an abandonment (A-05)', () => {
    expect(notificationsFor(finished('ABANDONED', 0))).toEqual([
      {
        recipientId: ids.author,
        type: NOTIFICATION_TYPES.attemptAbandoned,
        payload: {
          attemptId: ids.attempt,
          missionId: ids.mission,
          missionTitle,
          explorerId: ids.explorer,
          finishedAt: at,
        },
      },
    ]);
  });

  it('tells the explorer that an attempt was invalidated, with the reason (RD-09)', () => {
    const [draft] = notificationsFor(
      envelope('quest.attempt.invalidated.v1', {
        attemptId: ids.attempt,
        missionId: ids.mission,
        explorerId: ids.explorer,
        revokedXp: 120,
        reason: 'Missione non valida',
        invalidatedAt: at,
      }),
    );
    expect(draft).toMatchObject({
      recipientId: ids.explorer,
      type: NOTIFICATION_TYPES.attemptInvalidated,
      payload: { revokedXp: 120, reason: 'Missione non valida' },
    });
  });

  it('tells the explorer the review of their evidence', () => {
    const [draft] = notificationsFor(
      envelope('quest.evidence.reviewed.v1', {
        evidenceId: ids.evidence,
        attemptId: ids.attempt,
        missionId: ids.mission,
        missionTitle,
        objectiveId: ids.objective,
        explorerId: ids.explorer,
        reviewerId: ids.author,
        decision: 'REJECTED',
        feedback: 'La foto è sfocata',
        reviewedAt: at,
      }),
    );
    expect(draft).toMatchObject({
      recipientId: ids.explorer,
      type: NOTIFICATION_TYPES.evidenceReviewed,
      payload: {
        missionTitle,
        decision: 'REJECTED',
        feedback: 'La foto è sfocata',
      },
    });
    // Who reviewed it stays out of the notification.
    expect(draft.payload).not.toHaveProperty('reviewerId');
  });

  it('ignores events that notify nobody', () => {
    expect(
      notificationsFor(
        envelope('quest.mission.withdrawn.v1', {
          missionId: ids.mission,
          authorId: ids.author,
          withdrawnAt: at,
        }),
      ),
    ).toEqual([]);
  });

  it('rejects a payload that breaks its contract', () => {
    expect(() => notificationsFor(finished('SUCCEEDED', 0))).toThrow(
      InvalidEventError,
    );
  });
});
