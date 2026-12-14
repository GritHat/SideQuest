import {
  questAttemptAcceptedV1,
  questAttemptFinishedV1,
  questEvidenceReviewedV1,
} from '@sidequest/contracts';

import {
  createDraftMission,
  publishMission,
} from '../../missions/domain/mission.lifecycle.js';
import {
  abandonAttempt,
  createAttempt,
  reconcileAttemptExpiration,
} from '../domain/attempt.lifecycle.js';
import {
  completeObjective,
  reviewEvidence,
  submitEvidence,
} from '../domain/evidence.lifecycle.js';
import {
  attemptAccepted,
  attemptFinished,
  evidenceReviewed,
} from './attempt-events.js';

const AUTHOR = '0193a7c0-0000-7000-8000-000000000001';
const EXPLORER = '0193a7c0-0000-7000-8000-000000000002';
const T0 = new Date('2026-12-07T10:00:00.000Z');

const mission = publishMission(
  createDraftMission(
    {
      id: '0193a7c0-0000-7000-8000-000000000003',
      authorId: AUTHOR,
      title: 'Hidden Courtyard',
      presentation: 'SECRET_PRESENTATION',
      category: 'MYSTERY',
      difficulty: 'HARD',
      mode: 'SECRET_TIMED',
      durationMinutes: 10,
      location: { lat: 44.4949, lng: 11.3426 },
      objectives: [
        {
          id: '0193a7c0-0000-7000-8000-000000000004',
          order: 1,
          title: 'SECRET_OBJECTIVE',
          description: 'Enter via the side door',
          kind: 'SELF_REPORTED',
          evidenceFormat: null,
        },
      ],
    },
    T0,
    () => ({ bearingRad: 0, distanceMeters: 100 }),
  ),
  AUTHOR,
  T0,
);
const attempt = createAttempt(
  { id: '0193a7c0-0000-7000-8000-000000000005', mission, explorerId: EXPLORER },
  T0,
);

describe('attempt events', () => {
  it('builds an accepted event that satisfies the v1 contract and carries no secret', () => {
    const event = attemptAccepted(attempt, mission);

    expect(questAttemptAcceptedV1.payload.parse(event.payload)).toEqual({
      attemptId: attempt.id,
      missionId: mission.id,
      missionTitle: 'Hidden Courtyard',
      explorerId: EXPLORER,
      authorId: AUTHOR,
      acceptedAt: '2026-12-07T10:00:00.000Z',
      deadline: '2026-12-07T10:10:00.000Z',
    });
    expect(event.occurredAt).toEqual(T0);
    const json = JSON.stringify(event.payload);
    expect(json).not.toContain('SECRET_PRESENTATION');
    expect(json).not.toContain('SECRET_OBJECTIVE');
    expect(json).not.toContain('44.4949');
  });

  it('builds finished events for ABANDONED and EXPIRED with no XP', () => {
    const abandoned = abandonAttempt(
      attempt,
      EXPLORER,
      new Date('2026-12-07T10:03:00.000Z'),
    );
    expect(
      questAttemptFinishedV1.payload.parse(
        attemptFinished(abandoned, mission).payload,
      ),
    ).toMatchObject({
      outcome: 'ABANDONED',
      authorId: AUTHOR,
      xp: 0,
      durationMs: 3 * 60_000,
      category: 'MYSTERY',
      mode: 'SECRET_TIMED',
    });

    const { attempt: expired } = reconcileAttemptExpiration(
      attempt,
      new Date('2026-12-07T10:30:00.000Z'),
    );
    const event = attemptFinished(expired, mission);
    // Expiry happens at the deadline, not when it was noticed (A-06).
    expect(event.occurredAt).toEqual(new Date('2026-12-07T10:10:00.000Z'));
    expect(questAttemptFinishedV1.payload.parse(event.payload)).toMatchObject({
      outcome: 'EXPIRED',
      xp: 0,
      durationMs: 10 * 60_000,
    });
  });

  it('refuses an attempt that is not finished', () => {
    expect(() => attemptFinished(attempt, mission)).toThrow(/is not finished/);
  });

  it('builds a SUCCEEDED finished event with mission XP and an evidenceReviewed event matching v1 contracts', () => {
    const tDone = new Date('2026-12-07T10:04:00.000Z');
    const succeeded = completeObjective(
      {
        attempt,
        mission,
        objectiveId: mission.objectives[0].id,
        actorId: EXPLORER,
      },
      tDone,
    );
    const finishedEvent = attemptFinished(succeeded, mission);
    expect(
      questAttemptFinishedV1.payload.parse(finishedEvent.payload),
    ).toMatchObject({
      outcome: 'SUCCEEDED',
      xp: 200,
      durationMs: 4 * 60_000,
    });

    const photoMission = publishMission(
      createDraftMission(
        {
          id: '0193a7c0-0000-7000-8000-000000000006',
          authorId: AUTHOR,
          title: 'Photo Quest',
          presentation: 'Take a photo',
          category: 'URBAN',
          difficulty: 'EASY',
          mode: 'ORDINARY',
          objectives: [
            {
              id: '0193a7c0-0000-7000-8000-000000000007',
              order: 1,
              title: 'SECRET_PHOTO_OBJ',
              description: 'Snap the door',
              kind: 'EVIDENCE_REQUIRED',
              evidenceFormat: 'TEXT',
            },
          ],
        },
        T0,
      ),
      AUTHOR,
      T0,
    );
    const photoAttempt = createAttempt(
      {
        id: '0193a7c0-0000-7000-8000-000000000008',
        mission: photoMission,
        explorerId: EXPLORER,
      },
      T0,
    );
    const submitted = submitEvidence(
      {
        attempt: photoAttempt,
        mission: photoMission,
        objectiveId: photoMission.objectives[0].id,
        actorId: EXPLORER,
        evidenceId: '0193a7c0-0000-7000-8000-000000000009',
        payload: { format: 'TEXT', text: 'SECRET_EVIDENCE_TEXT' },
      },
      new Date('2026-12-07T10:02:00.000Z'),
    );
    const reviewed = reviewEvidence(
      {
        attempt: submitted.attempt,
        mission: photoMission,
        evidence: submitted.evidence,
        existingReview: null,
        reviewerId: AUTHOR,
        reviewerRoles: ['user'],
        reviewId: '0193a7c0-0000-7000-8000-000000000010',
        decision: 'REJECTED',
        feedback: 'Needs more detail',
      },
      new Date('2026-12-07T10:05:00.000Z'),
    );

    const reviewEvent = evidenceReviewed(
      reviewed.attempt,
      photoMission,
      submitted.evidence,
      reviewed.review,
    );
    expect(questEvidenceReviewedV1.payload.parse(reviewEvent.payload)).toEqual({
      evidenceId: submitted.evidence.id,
      attemptId: photoAttempt.id,
      missionId: photoMission.id,
      missionTitle: 'Photo Quest',
      objectiveId: photoMission.objectives[0].id,
      explorerId: EXPLORER,
      reviewerId: AUTHOR,
      decision: 'REJECTED',
      feedback: 'Needs more detail',
      reviewedAt: '2026-12-07T10:05:00.000Z',
    });
    const json = JSON.stringify(reviewEvent.payload);
    expect(json).not.toContain('SECRET_PHOTO_OBJ');
    expect(json).not.toContain('SECRET_EVIDENCE_TEXT');
  });
});
