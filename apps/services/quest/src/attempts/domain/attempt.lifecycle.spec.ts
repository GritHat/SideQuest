import { FakeClock } from '../../common/clock.js';
import type { Mission } from '../../missions/domain/mission.js';
import {
  createDraftMission,
  invalidateMission,
  publishMission,
  withdrawMission,
  type CreateDraftMissionInput,
} from '../../missions/domain/mission.lifecycle.js';
import {
  AttemptExpiredError,
  ForbiddenAttemptActionError,
  InvalidAttemptTransitionError,
  MissionUnavailableError,
  ObjectiveNotFoundError,
  ObjectiveRequiresEvidenceError,
  ForbiddenEvidenceVerificationError,
  InvalidEvidenceFeedbackError,
} from './attempt.errors.js';
import type { Attempt } from './attempt.js';
import {
  abandonAttempt,
  assertCanReadAttempt,
  computeRemainingMs,
  completeObjective,
  createAttempt,
  isAttemptExpiredAt,
  reconcileAttemptExpiration,
  verifyEvidence,
} from './attempt.lifecycle.js';
import type { EvidenceSubmission } from './attempt.types.js';

const AUTHOR_ID = 'author-1';
const EXPLORER_ID = 'explorer-1';
const OTHER_USER_ID = 'user-2';
const BASE_TIME = '2026-12-07T10:00:00.000Z';
const FIXED_OFFSET = () => ({ bearingRad: Math.PI / 4, distanceMeters: 120 });

function makePublishedMission(
  overrides: Partial<CreateDraftMissionInput> = {},
): Mission {
  const createdAt = new Date('2026-12-07T09:00:00.000Z');
  const draft = createDraftMission(
    {
      id: 'mission-1',
      authorId: AUTHOR_ID,
      title: 'Secret Tower Run',
      presentation: 'Reach the hidden tower before time runs out.',
      category: 'URBAN',
      difficulty: 'MEDIUM',
      mode: 'SECRET_TIMED',
      durationMinutes: 30,
      objectives: [
        {
          id: 'obj-1',
          order: 1,
          title: 'First clue',
          description: 'Find the plaque',
          kind: 'SELF_REPORTED',
          evidenceFormat: null,
        },
        {
          id: 'obj-2',
          order: 2,
          title: 'Final photo',
          description: 'Photograph the tower',
          kind: 'EVIDENCE_REQUIRED',
          evidenceFormat: 'IMAGE',
        },
      ],
      ...overrides,
    },
    createdAt,
    FIXED_OFFSET,
  );
  return publishMission(draft, AUTHOR_ID, createdAt, FIXED_OFFSET);
}

describe('Attempt domain lifecycle (R04)', () => {
  describe('availability & creation (RD-02, RD-03, RD-06, A-03, A-04)', () => {
    it('creates an IN_PROGRESS attempt for a SECRET_TIMED mission with deadline = acceptedAt + durationMinutes', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission({
        mode: 'SECRET_TIMED',
        durationMinutes: 30,
      });

      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      expect(attempt.status).toBe('IN_PROGRESS');
      expect(attempt.acceptedAt).toEqual(new Date(BASE_TIME));
      expect(attempt.deadline).toEqual(new Date('2026-12-07T10:30:00.000Z'));
      expect(attempt.finishedAt).toBeNull();
      expect(attempt.objectivesProgress).toEqual([
        { objectiveId: 'obj-1', status: 'PENDING', completedAt: null },
        { objectiveId: 'obj-2', status: 'PENDING', completedAt: null },
      ]);
    });

    it('uses availabilityWindow.endsAt (or null) as deadline for ORDINARY missions', () => {
      const clock = new FakeClock(BASE_TIME);
      const openMission = makePublishedMission({
        mode: 'ORDINARY',
        durationMinutes: null,
      });
      const openAttempt = createAttempt(
        { id: 'attempt-open', mission: openMission, explorerId: EXPLORER_ID },
        clock.now(),
      );
      expect(openAttempt.deadline).toBeNull();
      expect(computeRemainingMs(openAttempt, clock.now())).toBeNull();

      const endsAt = new Date('2026-12-07T18:00:00.000Z');
      const boundedMission = makePublishedMission({
        mode: 'ORDINARY',
        durationMinutes: null,
        availabilityWindow: { startsAt: null, endsAt },
      });
      const boundedAttempt = createAttempt(
        {
          id: 'attempt-bounded',
          mission: boundedMission,
          explorerId: EXPLORER_ID,
        },
        clock.now(),
      );
      expect(boundedAttempt.deadline).toEqual(endsAt);
    });

    it('rejects DRAFT, WITHDRAWN and INVALIDATED missions (UC-04.1 ext. 6b)', () => {
      const clock = new FakeClock(BASE_TIME);
      const draft = createDraftMission(
        {
          id: 'mission-draft',
          authorId: AUTHOR_ID,
          title: 'Draft',
          difficulty: 'EASY',
          mode: 'ORDINARY',
        },
        clock.now(),
      );
      const published = makePublishedMission();
      const withdrawn = withdrawMission(published, AUTHOR_ID, clock.now());
      const invalidated = invalidateMission(
        published,
        ['admin'],
        'Unsafe',
        clock.now(),
      );

      for (const mission of [draft, withdrawn, invalidated]) {
        expect(() =>
          createAttempt(
            { id: 'attempt-x', mission, explorerId: EXPLORER_ID },
            clock.now(),
          ),
        ).toThrow(MissionUnavailableError);
      }
    });

    it('forbids the mission author from accepting their own mission (RD-03, A-04)', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission();

      expect(() =>
        createAttempt(
          { id: 'attempt-self', mission, explorerId: AUTHOR_ID },
          clock.now(),
        ),
      ).toThrow(MissionUnavailableError);
    });

    it('enforces availabilityWindow boundaries (startsAt inclusive, endsAt exclusive per A-03)', () => {
      const startsAt = new Date('2026-12-07T10:00:00.000Z');
      const endsAt = new Date('2026-12-07T12:00:00.000Z');
      const mission = makePublishedMission({
        mode: 'ORDINARY',
        durationMinutes: null,
        availabilityWindow: { startsAt, endsAt },
      });

      // startsAt - 1 ms: not yet available
      expect(() =>
        createAttempt(
          { id: 'a1', mission, explorerId: EXPLORER_ID },
          new Date(startsAt.getTime() - 1),
        ),
      ).toThrow(MissionUnavailableError);

      // startsAt: available
      expect(
        createAttempt(
          { id: 'a2', mission, explorerId: EXPLORER_ID },
          new Date(startsAt.getTime()),
        ).status,
      ).toBe('IN_PROGRESS');

      // endsAt - 1 ms: available
      expect(
        createAttempt(
          { id: 'a3', mission, explorerId: EXPLORER_ID },
          new Date(endsAt.getTime() - 1),
        ).status,
      ).toBe('IN_PROGRESS');

      // endsAt (t = endsAt): out of time (A-03)
      expect(() =>
        createAttempt(
          { id: 'a4', mission, explorerId: EXPLORER_ID },
          new Date(endsAt.getTime()),
        ),
      ).toThrow(MissionUnavailableError);
    });
  });

  describe('expiration boundary values with FakeClock (RD-06, A-03, A-06, RNF-06)', () => {
    it('keeps IN_PROGRESS at deadline - 1 ms and expires at exact t = deadline and deadline + 1 ms', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission({
        mode: 'SECRET_TIMED',
        durationMinutes: 10,
      });
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );
      const deadlineMs = attempt.deadline!.getTime();

      // t = deadline - 1 ms -> still IN_PROGRESS with 1 ms remaining
      clock.advanceTo(new Date(deadlineMs - 1));
      expect(isAttemptExpiredAt(attempt, clock.now())).toBe(false);
      expect(computeRemainingMs(attempt, clock.now())).toBe(1);
      const before = reconcileAttemptExpiration(attempt, clock.now());
      expect(before.changed).toBe(false);
      expect(before.attempt.status).toBe('IN_PROGRESS');

      // t = deadline -> EXPIRED (A-03: t = deadline is out of time)
      clock.advanceBy(1);
      expect(isAttemptExpiredAt(attempt, clock.now())).toBe(true);
      const atDeadline = reconcileAttemptExpiration(attempt, clock.now());
      expect(atDeadline.changed).toBe(true);
      expect(atDeadline.attempt.status).toBe('EXPIRED');
      expect(atDeadline.attempt.finishedAt).toEqual(attempt.deadline);
      expect(computeRemainingMs(atDeadline.attempt, clock.now())).toBe(0);

      // t = deadline + 1 ms -> already EXPIRED, reconciling again is a no-op
      clock.advanceBy(1);
      const afterDeadline = reconcileAttemptExpiration(
        atDeadline.attempt,
        clock.now(),
      );
      expect(afterDeadline.changed).toBe(false);
      expect(computeRemainingMs(afterDeadline.attempt, clock.now())).toBe(0);
    });

    it('does not auto-expire an IN_REVIEW attempt when deadline passes (RD-04)', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission({
        mode: 'SECRET_TIMED',
        durationMinutes: 10,
      });
      const inReview: Attempt = {
        ...createAttempt(
          { id: 'attempt-review', mission, explorerId: EXPLORER_ID },
          clock.now(),
        ),
        status: 'IN_REVIEW',
      };

      clock.advanceBy(20 * 60_000);
      const reconciled = reconcileAttemptExpiration(inReview, clock.now());
      expect(reconciled.changed).toBe(false);
      expect(reconciled.attempt.status).toBe('IN_REVIEW');
      expect(computeRemainingMs(reconciled.attempt, clock.now())).toBe(0);
    });

    it('never expires an open-ended ORDINARY attempt (deadline = null)', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission({
        mode: 'ORDINARY',
        durationMinutes: null,
      });
      const attempt = createAttempt(
        { id: 'attempt-open', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      clock.advanceBy(365 * 24 * 60 * 60_000);
      expect(isAttemptExpiredAt(attempt, clock.now())).toBe(false);
      expect(reconcileAttemptExpiration(attempt, clock.now()).changed).toBe(
        false,
      );
      expect(computeRemainingMs(attempt, clock.now())).toBeNull();
    });
  });

  describe('objective completion (UC-05.1)', () => {
    it('rejects completion at the deadline and for evidence objectives', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission({
        mode: 'SECRET_TIMED',
        durationMinutes: 10,
      });
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      clock.advanceBy(10 * 60_000);
      expect(() =>
        completeObjective(
          attempt,
          mission.objectives[0],
          EXPLORER_ID,
          clock.now(),
        ),
      ).toThrow(AttemptExpiredError);

      const active = createAttempt(
        { id: 'attempt-2', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );
      expect(() =>
        completeObjective(
          active,
          mission.objectives[1],
          EXPLORER_ID,
          clock.now(),
        ),
      ).toThrow(ObjectiveRequiresEvidenceError);
      expect(() =>
        completeObjective(
          active,
          { ...mission.objectives[0], id: 'missing' },
          EXPLORER_ID,
          clock.now(),
        ),
      ).toThrow(ObjectiveNotFoundError);
    });

    it('completes only once and preserves the original completedAt', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission({
        mode: 'SECRET_TIMED',
        durationMinutes: 30,
      });
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      clock.advanceBy(5_000);
      const completed = completeObjective(
        attempt,
        mission.objectives[0],
        EXPLORER_ID,
        clock.now(),
      );
      clock.advanceBy(1_000);
      expect(
        completeObjective(
          completed,
          mission.objectives[0],
          EXPLORER_ID,
          clock.now(),
        ),
      ).toBe(completed);
    });
  });

  describe('abandonment & access policy (UC-05.4, A-05, A-06, RNF-02)', () => {
    it('permanently abandons an active IN_PROGRESS or IN_REVIEW attempt', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission({
        mode: 'SECRET_TIMED',
        durationMinutes: 15,
      });
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      clock.advanceBy(5 * 60_000);
      const abandoned = abandonAttempt(attempt, EXPLORER_ID, clock.now());
      expect(abandoned.status).toBe('ABANDONED');
      expect(abandoned.finishedAt).toEqual(clock.now());
      expect(computeRemainingMs(abandoned, clock.now())).toBe(0);

      // Already ABANDONED cannot be abandoned again (definitive state, A-05)
      expect(() => abandonAttempt(abandoned, EXPLORER_ID, clock.now())).toThrow(
        InvalidAttemptTransitionError,
      );

      // IN_REVIEW can still be abandoned by the explorer
      const inReview: Attempt = { ...attempt, status: 'IN_REVIEW' };
      expect(abandonAttempt(inReview, EXPLORER_ID, clock.now()).status).toBe(
        'ABANDONED',
      );
    });

    it('rejects abandoning an overdue IN_PROGRESS or EXPIRED attempt with AttemptExpiredError (A-06)', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission({
        mode: 'SECRET_TIMED',
        durationMinutes: 10,
      });
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      clock.advanceBy(10 * 60_000); // exact t = deadline
      expect(() => abandonAttempt(attempt, EXPLORER_ID, clock.now())).toThrow(
        AttemptExpiredError,
      );

      const expired = reconcileAttemptExpiration(attempt, clock.now()).attempt;
      expect(() => abandonAttempt(expired, EXPLORER_ID, clock.now())).toThrow(
        AttemptExpiredError,
      );
    });

    it('rejects abandoning a SUCCEEDED attempt and enforces explorer ownership', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission();
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      expect(() => abandonAttempt(attempt, OTHER_USER_ID, clock.now())).toThrow(
        ForbiddenAttemptActionError,
      );

      const succeeded: Attempt = {
        ...attempt,
        status: 'SUCCEEDED',
        finishedAt: clock.now(),
      };
      expect(() => abandonAttempt(succeeded, EXPLORER_ID, clock.now())).toThrow(
        InvalidAttemptTransitionError,
      );

      expect(() => assertCanReadAttempt(attempt, EXPLORER_ID)).not.toThrow();
      expect(() => assertCanReadAttempt(attempt, OTHER_USER_ID)).toThrow(
        ForbiddenAttemptActionError,
      );
    });
  });

  describe('evidence verification (UC-05.3, RD-04, RD-07, A-08)', () => {
    it('approves the final submitted objective and awards XP once', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission();
      const attempt: Attempt = {
        ...createAttempt(
          { id: 'attempt-review', mission, explorerId: EXPLORER_ID },
          clock.now(),
        ),
        status: 'IN_REVIEW',
        objectivesProgress: mission.objectives.map((objective, index) => ({
          objectiveId: objective.id,
          status: index === 0 ? 'COMPLETED' : 'SUBMITTED',
          completedAt: index === 0 ? clock.now() : null,
        })),
      };
      const evidence: EvidenceSubmission = {
        id: 'evidence-1',
        attemptId: attempt.id,
        objectiveId: mission.objectives[1]!.id,
        submittedAt: clock.now(),
      };

      const result = verifyEvidence(
        attempt,
        mission,
        evidence,
        AUTHOR_ID,
        ['user'],
        'APPROVED',
        null,
        'review-1',
        'xp-1',
        clock.now(),
      );

      expect(result.attempt.status).toBe('SUCCEEDED');
      expect(result.attempt.finishedAt).toEqual(clock.now());
      expect(result.review.decision).toBe('APPROVED');
      expect(result.xpAward).toMatchObject({
        attemptId: attempt.id,
        missionId: mission.id,
        explorerId: EXPLORER_ID,
        xp: mission.xp,
      });
    });

    it('rejects with required feedback and returns the objective to PENDING', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission();
      const attempt: Attempt = {
        ...createAttempt(
          { id: 'attempt-review', mission, explorerId: EXPLORER_ID },
          clock.now(),
        ),
        status: 'IN_REVIEW',
        objectivesProgress: mission.objectives.map((objective) => ({
          objectiveId: objective.id,
          status:
            objective.kind === 'EVIDENCE_REQUIRED' ? 'SUBMITTED' : 'COMPLETED',
          completedAt:
            objective.kind === 'EVIDENCE_REQUIRED' ? null : clock.now(),
        })),
      };
      const evidence: EvidenceSubmission = {
        id: 'evidence-1',
        attemptId: attempt.id,
        objectiveId: mission.objectives[1]!.id,
        submittedAt: clock.now(),
      };

      expect(() =>
        verifyEvidence(
          attempt,
          mission,
          evidence,
          AUTHOR_ID,
          ['user'],
          'REJECTED',
          null,
          'review-1',
          'xp-1',
          clock.now(),
        ),
      ).toThrow(InvalidEvidenceFeedbackError);

      const result = verifyEvidence(
        attempt,
        mission,
        evidence,
        AUTHOR_ID,
        ['user'],
        'REJECTED',
        'The photo is not legible',
        'review-1',
        'xp-1',
        clock.now(),
      );
      expect(result.attempt.status).toBe('IN_PROGRESS');
      expect(result.attempt.objectivesProgress[1]?.status).toBe('PENDING');
      expect(result.xpAward).toBeNull();
    });

    it('rejecting after the deadline makes the attempt EXPIRED', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission({ durationMinutes: 10 });
      const attempt: Attempt = {
        ...createAttempt(
          { id: 'attempt-review', mission, explorerId: EXPLORER_ID },
          clock.now(),
        ),
        status: 'IN_REVIEW',
        objectivesProgress: mission.objectives.map((objective) => ({
          objectiveId: objective.id,
          status:
            objective.kind === 'EVIDENCE_REQUIRED' ? 'SUBMITTED' : 'COMPLETED',
          completedAt:
            objective.kind === 'EVIDENCE_REQUIRED' ? null : clock.now(),
        })),
      };
      const evidence: EvidenceSubmission = {
        id: 'evidence-1',
        attemptId: attempt.id,
        objectiveId: mission.objectives[1]!.id,
        submittedAt: clock.now(),
      };

      clock.advanceBy(10 * 60_000);
      const result = verifyEvidence(
        attempt,
        mission,
        evidence,
        AUTHOR_ID,
        ['user'],
        'REJECTED',
        'The photo is not legible',
        'review-1',
        'xp-1',
        clock.now(),
      );

      expect(result.attempt.status).toBe('EXPIRED');
      expect(result.xpAward).toBeNull();
    });

    it('allows only the mission author or an admin', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission();
      const attempt: Attempt = {
        ...createAttempt(
          { id: 'attempt-review', mission, explorerId: EXPLORER_ID },
          clock.now(),
        ),
        status: 'IN_REVIEW',
        objectivesProgress: mission.objectives.map((objective) => ({
          objectiveId: objective.id,
          status: 'SUBMITTED',
          completedAt: null,
        })),
      };
      const evidence: EvidenceSubmission = {
        id: 'evidence-1',
        attemptId: attempt.id,
        objectiveId: mission.objectives[1]!.id,
        submittedAt: clock.now(),
      };

      expect(() =>
        verifyEvidence(
          attempt,
          mission,
          evidence,
          OTHER_USER_ID,
          ['user'],
          'APPROVED',
          null,
          'review-1',
          'xp-1',
          clock.now(),
        ),
      ).toThrow(ForbiddenEvidenceVerificationError);

      expect(() =>
        verifyEvidence(
          attempt,
          mission,
          evidence,
          'admin-1',
          ['admin'],
          'APPROVED',
          null,
          'review-1',
          'xp-1',
          clock.now(),
        ),
      ).not.toThrow();
    });
  });
});
