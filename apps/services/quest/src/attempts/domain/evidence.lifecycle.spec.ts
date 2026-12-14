import { FakeClock } from '../../common/clock.js';
import type { Mission } from '../../missions/domain/mission.js';
import {
  createDraftMission,
  publishMission,
  type CreateDraftMissionInput,
} from '../../missions/domain/mission.lifecycle.js';
import {
  AttemptExpiredError,
  ForbiddenAttemptActionError,
  InvalidAttemptTransitionError,
} from './attempt.errors.js';
import { abandonAttempt, createAttempt } from './attempt.lifecycle.js';
import {
  EvidenceAlreadyReviewedError,
  EvidenceFileTooLargeError,
  EvidenceNotFoundError,
  EvidenceNotRequiredError,
  EvidenceRequiredError,
  InvalidEvidenceContentError,
  InvalidObjectiveProgressTransitionError,
  ObjectiveNotFoundError,
  ReviewFeedbackRequiredError,
  UnsupportedEvidenceMediaTypeError,
} from './evidence.errors.js';
import {
  MAX_EVIDENCE_FEEDBACK_LENGTH,
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_TEXT_LENGTH,
} from './evidence.js';
import {
  assertCanReadEvidenceBlob,
  assertCanReviewMissionEvidence,
  completeObjective,
  detectImageMimeType,
  reviewEvidence,
  submitEvidence,
  validateEvidenceImage,
  validateEvidenceText,
} from './evidence.lifecycle.js';

const AUTHOR_ID = 'author-1';
const EXPLORER_ID = 'explorer-1';
const ADMIN_ID = 'admin-1';
const OTHER_USER_ID = 'user-2';
const BASE_TIME = '2026-12-07T10:00:00.000Z';
const FIXED_OFFSET = () => ({ bearingRad: Math.PI / 4, distanceMeters: 120 });

const VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
]);
const VALID_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const VALID_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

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
          id: 'obj-self',
          order: 1,
          title: 'First clue',
          description: 'Find the plaque',
          kind: 'SELF_REPORTED',
          evidenceFormat: null,
        },
        {
          id: 'obj-photo',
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

describe('Evidence & progress domain lifecycle (R05)', () => {
  describe('magic bytes, file size and text validation (ADR-12)', () => {
    it('detects PNG, JPEG, and WebP from magic bytes and rejects other payloads', () => {
      expect(detectImageMimeType(VALID_PNG)).toBe('image/png');
      expect(detectImageMimeType(VALID_JPEG)).toBe('image/jpeg');
      expect(detectImageMimeType(VALID_WEBP)).toBe('image/webp');

      expect(detectImageMimeType(new Uint8Array([]))).toBeNull();
      expect(
        detectImageMimeType(
          new TextEncoder().encode('<html>not an image</html>'),
        ),
      ).toBeNull();
      // Truncated WebP header (RIFF without WEBP at offset 8)
      expect(
        detectImageMimeType(
          new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00]),
        ),
      ).toBeNull();
    });

    it('validates image size boundaries (<= 5 MiB) and media type', () => {
      expect(validateEvidenceImage(VALID_PNG)).toEqual({
        mimeType: 'image/png',
        sizeBytes: VALID_PNG.byteLength,
      });

      expect(() => validateEvidenceImage(new Uint8Array(0))).toThrow(
        InvalidEvidenceContentError,
      );

      const exactLimit = new Uint8Array(MAX_EVIDENCE_FILE_BYTES);
      exactLimit.set(VALID_JPEG, 0);
      expect(validateEvidenceImage(exactLimit)).toEqual({
        mimeType: 'image/jpeg',
        sizeBytes: MAX_EVIDENCE_FILE_BYTES,
      });

      const overLimit = new Uint8Array(MAX_EVIDENCE_FILE_BYTES + 1);
      overLimit.set(VALID_JPEG, 0);
      expect(() => validateEvidenceImage(overLimit)).toThrow(
        EvidenceFileTooLargeError,
      );

      expect(() =>
        validateEvidenceImage(new TextEncoder().encode('fake jpg')),
      ).toThrow(UnsupportedEvidenceMediaTypeError);
    });

    it('trims text evidence and rejects empty or oversized strings', () => {
      expect(validateEvidenceText('  Found the inscription  ')).toBe(
        'Found the inscription',
      );
      expect(() => validateEvidenceText('   \n\t  ')).toThrow(
        InvalidEvidenceContentError,
      );
      expect(() =>
        validateEvidenceText('a'.repeat(MAX_EVIDENCE_TEXT_LENGTH + 1)),
      ).toThrow(InvalidEvidenceContentError);
    });
  });

  describe('completeObjective (UC-05.1, UC-05.5)', () => {
    it('completes a SELF_REPORTED objective and finishes the attempt when all objectives are COMPLETED', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission({
        objectives: [
          {
            id: 'obj-1',
            order: 1,
            title: 'Step 1',
            description: 'Do step 1',
            kind: 'SELF_REPORTED',
            evidenceFormat: null,
          },
          {
            id: 'obj-2',
            order: 2,
            title: 'Step 2',
            description: 'Do step 2',
            kind: 'SELF_REPORTED',
            evidenceFormat: null,
          },
        ],
      });
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      clock.advanceBy(5 * 60_000);
      const afterFirst = completeObjective(
        { attempt, mission, objectiveId: 'obj-1', actorId: EXPLORER_ID },
        clock.now(),
      );
      expect(afterFirst.status).toBe('IN_PROGRESS');
      expect(afterFirst.finishedAt).toBeNull();
      expect(afterFirst.objectivesProgress[0]).toEqual({
        objectiveId: 'obj-1',
        status: 'COMPLETED',
        completedAt: clock.now(),
      });

      clock.advanceBy(5 * 60_000);
      const afterSecond = completeObjective(
        {
          attempt: afterFirst,
          mission,
          objectiveId: 'obj-2',
          actorId: EXPLORER_ID,
        },
        clock.now(),
      );
      expect(afterSecond.status).toBe('SUCCEEDED');
      expect(afterSecond.finishedAt).toEqual(clock.now());
    });

    it('transitions attempt to IN_REVIEW when the last unmarked objective is completed and another is SUBMITTED', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission();
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      clock.advanceBy(5 * 60_000);
      const submitted = submitEvidence(
        {
          attempt,
          mission,
          objectiveId: 'obj-photo',
          actorId: EXPLORER_ID,
          evidenceId: 'ev-1',
          payload: { format: 'IMAGE', data: VALID_WEBP },
        },
        clock.now(),
      );
      expect(submitted.attempt.status).toBe('IN_PROGRESS');

      clock.advanceBy(2 * 60_000);
      const completed = completeObjective(
        {
          attempt: submitted.attempt,
          mission,
          objectiveId: 'obj-self',
          actorId: EXPLORER_ID,
        },
        clock.now(),
      );
      expect(completed.status).toBe('IN_REVIEW');
      expect(completed.finishedAt).toBeNull();
    });

    it('enforces ownership, expiration (A-03), objective kind, and status guards', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission();
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      expect(() =>
        completeObjective(
          { attempt, mission, objectiveId: 'obj-self', actorId: OTHER_USER_ID },
          clock.now(),
        ),
      ).toThrow(ForbiddenAttemptActionError);

      expect(() =>
        completeObjective(
          { attempt, mission, objectiveId: 'obj-photo', actorId: EXPLORER_ID },
          clock.now(),
        ),
      ).toThrow(EvidenceRequiredError);

      expect(() =>
        completeObjective(
          { attempt, mission, objectiveId: 'unknown', actorId: EXPLORER_ID },
          clock.now(),
        ),
      ).toThrow(ObjectiveNotFoundError);

      const doneOnce = completeObjective(
        { attempt, mission, objectiveId: 'obj-self', actorId: EXPLORER_ID },
        clock.now(),
      );
      expect(() =>
        completeObjective(
          {
            attempt: doneOnce,
            mission,
            objectiveId: 'obj-self',
            actorId: EXPLORER_ID,
          },
          clock.now(),
        ),
      ).toThrow(InvalidObjectiveProgressTransitionError);

      const abandoned = abandonAttempt(attempt, EXPLORER_ID, clock.now());
      expect(() =>
        completeObjective(
          {
            attempt: abandoned,
            mission,
            objectiveId: 'obj-self',
            actorId: EXPLORER_ID,
          },
          clock.now(),
        ),
      ).toThrow(InvalidAttemptTransitionError);

      // Exact t = deadline -> AttemptExpiredError (A-03)
      clock.advanceBy(30 * 60_000);
      expect(() =>
        completeObjective(
          { attempt, mission, objectiveId: 'obj-self', actorId: EXPLORER_ID },
          clock.now(),
        ),
      ).toThrow(AttemptExpiredError);
    });
  });

  describe('submitEvidence (UC-05.2, ADR-12)', () => {
    it('submits IMAGE and TEXT evidence and moves attempt to IN_REVIEW when all objectives are marked', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission({
        objectives: [
          {
            id: 'obj-text',
            order: 1,
            title: 'Write answer',
            description: 'Copy the inscription',
            kind: 'EVIDENCE_REQUIRED',
            evidenceFormat: 'TEXT',
          },
          {
            id: 'obj-photo',
            order: 2,
            title: 'Take photo',
            description: 'Photograph the tower',
            kind: 'EVIDENCE_REQUIRED',
            evidenceFormat: 'IMAGE',
          },
        ],
      });
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      clock.advanceBy(3 * 60_000);
      const textRes = submitEvidence(
        {
          attempt,
          mission,
          objectiveId: 'obj-text',
          actorId: EXPLORER_ID,
          evidenceId: 'ev-text',
          payload: { format: 'TEXT', text: '  Anno 1420  ' },
        },
        clock.now(),
      );
      expect(textRes.attempt.status).toBe('IN_PROGRESS');
      expect(textRes.blob).toBeNull();
      expect(textRes.evidence).toEqual({
        id: 'ev-text',
        attemptId: 'attempt-1',
        objectiveId: 'obj-text',
        format: 'TEXT',
        textContent: 'Anno 1420',
        mimeType: null,
        sizeBytes: null,
        submittedAt: clock.now(),
      });

      clock.advanceBy(2 * 60_000);
      const imgRes = submitEvidence(
        {
          attempt: textRes.attempt,
          mission,
          objectiveId: 'obj-photo',
          actorId: EXPLORER_ID,
          evidenceId: 'ev-img',
          payload: { format: 'IMAGE', data: VALID_PNG },
        },
        clock.now(),
      );
      expect(imgRes.attempt.status).toBe('IN_REVIEW');
      expect(imgRes.blob).toBe(VALID_PNG);
      expect(imgRes.evidence.mimeType).toBe('image/png');
      expect(imgRes.evidence.sizeBytes).toBe(VALID_PNG.byteLength);
    });

    it('rejects SELF_REPORTED objectives, format mismatches, duplicate submissions, and expired attempts', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission();
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      expect(() =>
        submitEvidence(
          {
            attempt,
            mission,
            objectiveId: 'obj-self',
            actorId: EXPLORER_ID,
            evidenceId: 'ev-1',
            payload: { format: 'TEXT', text: 'hello' },
          },
          clock.now(),
        ),
      ).toThrow(EvidenceNotRequiredError);

      expect(() =>
        submitEvidence(
          {
            attempt,
            mission,
            objectiveId: 'obj-photo',
            actorId: EXPLORER_ID,
            evidenceId: 'ev-1',
            payload: { format: 'TEXT', text: 'wrong format' },
          },
          clock.now(),
        ),
      ).toThrow(InvalidEvidenceContentError);

      const submitted = submitEvidence(
        {
          attempt,
          mission,
          objectiveId: 'obj-photo',
          actorId: EXPLORER_ID,
          evidenceId: 'ev-1',
          payload: { format: 'IMAGE', data: VALID_JPEG },
        },
        clock.now(),
      );
      expect(() =>
        submitEvidence(
          {
            attempt: submitted.attempt,
            mission,
            objectiveId: 'obj-photo',
            actorId: EXPLORER_ID,
            evidenceId: 'ev-2',
            payload: { format: 'IMAGE', data: VALID_JPEG },
          },
          clock.now(),
        ),
      ).toThrow(InvalidObjectiveProgressTransitionError);

      clock.advanceBy(30 * 60_000);
      expect(() =>
        submitEvidence(
          {
            attempt,
            mission,
            objectiveId: 'obj-photo',
            actorId: EXPLORER_ID,
            evidenceId: 'ev-late',
            payload: { format: 'IMAGE', data: VALID_JPEG },
          },
          clock.now(),
        ),
      ).toThrow(AttemptExpiredError);
    });
  });

  describe('reviewEvidence (UC-05.3, UC-05.5, RD-04, RD-07, A-03, A-04)', () => {
    it('approves evidence even after deadline while IN_REVIEW (A-03) and marks attempt SUCCEEDED', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission();
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      clock.advanceBy(10 * 60_000);
      const afterSelf = completeObjective(
        { attempt, mission, objectiveId: 'obj-self', actorId: EXPLORER_ID },
        clock.now(),
      );
      const { attempt: inReview, evidence } = submitEvidence(
        {
          attempt: afterSelf,
          mission,
          objectiveId: 'obj-photo',
          actorId: EXPLORER_ID,
          evidenceId: 'ev-1',
          payload: { format: 'IMAGE', data: VALID_PNG },
        },
        clock.now(),
      );
      expect(inReview.status).toBe('IN_REVIEW');

      // Review happens well after the 30 min deadline (A-03)
      clock.advanceBy(120 * 60_000);
      const reviewed = reviewEvidence(
        {
          attempt: inReview,
          mission,
          evidence,
          existingReview: null,
          reviewerId: AUTHOR_ID,
          reviewerRoles: ['user'],
          reviewId: 'rev-1',
          decision: 'APPROVED',
        },
        clock.now(),
      );

      expect(reviewed.attempt.status).toBe('SUCCEEDED');
      expect(reviewed.attempt.finishedAt).toEqual(clock.now());
      expect(reviewed.review).toEqual({
        id: 'rev-1',
        evidenceId: 'ev-1',
        reviewerId: AUTHOR_ID,
        decision: 'APPROVED',
        feedback: null,
        reviewedAt: clock.now(),
      });
    });

    it('rejects evidence before deadline, returns attempt to IN_PROGRESS, and allows resubmission + admin approval', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission();
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      clock.advanceBy(5 * 60_000);
      const afterSelf = completeObjective(
        { attempt, mission, objectiveId: 'obj-self', actorId: EXPLORER_ID },
        clock.now(),
      );
      const firstSub = submitEvidence(
        {
          attempt: afterSelf,
          mission,
          objectiveId: 'obj-photo',
          actorId: EXPLORER_ID,
          evidenceId: 'ev-1',
          payload: { format: 'IMAGE', data: VALID_JPEG },
        },
        clock.now(),
      );

      clock.advanceBy(5 * 60_000); // still 20 min before deadline
      const rejected = reviewEvidence(
        {
          attempt: firstSub.attempt,
          mission,
          evidence: firstSub.evidence,
          existingReview: null,
          reviewerId: AUTHOR_ID,
          reviewerRoles: ['user'],
          reviewId: 'rev-1',
          decision: 'REJECTED',
          feedback: '  Photo is too blurry  ',
        },
        clock.now(),
      );

      expect(rejected.attempt.status).toBe('IN_PROGRESS');
      expect(rejected.attempt.finishedAt).toBeNull();
      expect(rejected.review.feedback).toBe('Photo is too blurry');
      expect(
        rejected.attempt.objectivesProgress.find(
          (item) => item.objectiveId === 'obj-photo',
        )?.status,
      ).toBe('REJECTED');

      // Explorer resubmits before deadline and admin approves (RD-07)
      clock.advanceBy(5 * 60_000);
      const secondSub = submitEvidence(
        {
          attempt: rejected.attempt,
          mission,
          objectiveId: 'obj-photo',
          actorId: EXPLORER_ID,
          evidenceId: 'ev-2',
          payload: { format: 'IMAGE', data: VALID_WEBP },
        },
        clock.now(),
      );
      expect(secondSub.attempt.status).toBe('IN_REVIEW');

      const approved = reviewEvidence(
        {
          attempt: secondSub.attempt,
          mission,
          evidence: secondSub.evidence,
          existingReview: null,
          reviewerId: ADMIN_ID,
          reviewerRoles: ['admin'],
          reviewId: 'rev-2',
          decision: 'APPROVED',
          feedback: 'Sharp photo!',
        },
        clock.now(),
      );
      expect(approved.attempt.status).toBe('SUCCEEDED');
      expect(approved.review.feedback).toBe('Sharp photo!');
    });

    it('expires an IN_REVIEW attempt immediately when evidence is rejected at/after deadline (RD-04)', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission();
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      const afterSelf = completeObjective(
        { attempt, mission, objectiveId: 'obj-self', actorId: EXPLORER_ID },
        clock.now(),
      );
      const { attempt: inReview, evidence } = submitEvidence(
        {
          attempt: afterSelf,
          mission,
          objectiveId: 'obj-photo',
          actorId: EXPLORER_ID,
          evidenceId: 'ev-1',
          payload: { format: 'IMAGE', data: VALID_JPEG },
        },
        clock.now(),
      );

      // Advance past deadline
      clock.advanceBy(45 * 60_000);
      const rejected = reviewEvidence(
        {
          attempt: inReview,
          mission,
          evidence,
          existingReview: null,
          reviewerId: AUTHOR_ID,
          reviewerRoles: ['user'],
          reviewId: 'rev-1',
          decision: 'REJECTED',
          feedback: 'Wrong landmark',
        },
        clock.now(),
      );

      expect(rejected.attempt.status).toBe('EXPIRED');
      expect(rejected.attempt.finishedAt).toEqual(attempt.deadline);
    });

    it('enforces reviewer authorization, feedback rules (RD-07), and duplicate/mismatch guards', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission();
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );
      const { attempt: afterSub, evidence } = submitEvidence(
        {
          attempt,
          mission,
          objectiveId: 'obj-photo',
          actorId: EXPLORER_ID,
          evidenceId: 'ev-1',
          payload: { format: 'IMAGE', data: VALID_PNG },
        },
        clock.now(),
      );

      // Explorer or unrelated user cannot review
      expect(() =>
        reviewEvidence(
          {
            attempt: afterSub,
            mission,
            evidence,
            existingReview: null,
            reviewerId: EXPLORER_ID,
            reviewerRoles: ['user'],
            reviewId: 'rev-1',
            decision: 'APPROVED',
          },
          clock.now(),
        ),
      ).toThrow(ForbiddenAttemptActionError);

      // Rejecting without feedback fails (RD-07)
      expect(() =>
        reviewEvidence(
          {
            attempt: afterSub,
            mission,
            evidence,
            existingReview: null,
            reviewerId: AUTHOR_ID,
            reviewerRoles: ['user'],
            reviewId: 'rev-1',
            decision: 'REJECTED',
            feedback: '   ',
          },
          clock.now(),
        ),
      ).toThrow(ReviewFeedbackRequiredError);

      // Oversized feedback fails
      expect(() =>
        reviewEvidence(
          {
            attempt: afterSub,
            mission,
            evidence,
            existingReview: null,
            reviewerId: AUTHOR_ID,
            reviewerRoles: ['user'],
            reviewId: 'rev-1',
            decision: 'REJECTED',
            feedback: 'x'.repeat(MAX_EVIDENCE_FEEDBACK_LENGTH + 1),
          },
          clock.now(),
        ),
      ).toThrow(InvalidEvidenceContentError);

      // Already reviewed evidence cannot be reviewed again
      const first = reviewEvidence(
        {
          attempt: afterSub,
          mission,
          evidence,
          existingReview: null,
          reviewerId: AUTHOR_ID,
          reviewerRoles: ['user'],
          reviewId: 'rev-1',
          decision: 'APPROVED',
        },
        clock.now(),
      );
      expect(() =>
        reviewEvidence(
          {
            attempt: first.attempt,
            mission,
            evidence,
            existingReview: first.review,
            reviewerId: AUTHOR_ID,
            reviewerRoles: ['user'],
            reviewId: 'rev-2',
            decision: 'APPROVED',
          },
          clock.now(),
        ),
      ).toThrow(EvidenceAlreadyReviewedError);

      // Evidence belonging to another attempt fails
      expect(() =>
        reviewEvidence(
          {
            attempt: afterSub,
            mission,
            evidence: { ...evidence, attemptId: 'other-attempt' },
            existingReview: null,
            reviewerId: AUTHOR_ID,
            reviewerRoles: ['user'],
            reviewId: 'rev-3',
            decision: 'APPROVED',
          },
          clock.now(),
        ),
      ).toThrow(EvidenceNotFoundError);

      // Reviewing an IN_PROGRESS attempt after its deadline throws AttemptExpiredError
      clock.advanceBy(30 * 60_000);
      expect(() =>
        reviewEvidence(
          {
            attempt: afterSub,
            mission,
            evidence,
            existingReview: null,
            reviewerId: AUTHOR_ID,
            reviewerRoles: ['user'],
            reviewId: 'rev-4',
            decision: 'APPROVED',
          },
          clock.now(),
        ),
      ).toThrow(AttemptExpiredError);
    });
  });

  describe('access policies (RD-07, ADR-12)', () => {
    it('allows blob reads only for explorer, mission author, and admin', () => {
      const clock = new FakeClock(BASE_TIME);
      const mission = makePublishedMission();
      const attempt = createAttempt(
        { id: 'attempt-1', mission, explorerId: EXPLORER_ID },
        clock.now(),
      );

      expect(() =>
        assertCanReadEvidenceBlob(attempt, mission, EXPLORER_ID, ['user']),
      ).not.toThrow();
      expect(() =>
        assertCanReadEvidenceBlob(attempt, mission, AUTHOR_ID, ['user']),
      ).not.toThrow();
      expect(() =>
        assertCanReadEvidenceBlob(attempt, mission, ADMIN_ID, ['admin']),
      ).not.toThrow();
      expect(() =>
        assertCanReadEvidenceBlob(attempt, mission, OTHER_USER_ID, ['user']),
      ).toThrow(ForbiddenAttemptActionError);
    });

    it('allows evidence review only for mission author and admin', () => {
      const mission = makePublishedMission();

      expect(() =>
        assertCanReviewMissionEvidence(mission, AUTHOR_ID, ['user']),
      ).not.toThrow();
      expect(() =>
        assertCanReviewMissionEvidence(mission, ADMIN_ID, ['admin']),
      ).not.toThrow();
      expect(() =>
        assertCanReviewMissionEvidence(mission, EXPLORER_ID, ['user']),
      ).toThrow(ForbiddenAttemptActionError);
      expect(() =>
        assertCanReviewMissionEvidence(mission, OTHER_USER_ID, ['moderator']),
      ).toThrow(ForbiddenAttemptActionError);
    });
  });
});
