import { haversineDistanceMeters } from './approximate-zone.js';
import {
  ForbiddenMissionActionError,
  InvalidMissionTransitionError,
  MissionNotEditableError,
  MissionValidationError,
} from './mission.errors.js';
import type { Mission } from './mission.js';
import {
  assertCanDeleteMission,
  createDraftMission,
  invalidateMission,
  publishMission,
  updateMission,
  withdrawMission,
  type CreateDraftMissionInput,
} from './mission.lifecycle.js';
import type { MissionDifficulty, Objective } from './mission.types.js';

const NOW = new Date('2026-12-07T10:00:00.000Z');
const LATER = new Date('2026-12-07T10:30:00.000Z');
const AUTHOR_ID = 'author-1';
const OTHER_USER_ID = 'user-2';
const BOLOGNA = { lat: 44.4949, lng: 11.3426 };
const FIXED_OFFSET = () => ({ bearingRad: Math.PI / 3, distanceMeters: 120 });

function makeObjectives(count: number): Objective[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `obj-${idx + 1}`,
    order: idx + 1,
    title: `Objective ${idx + 1}`,
    description: `Complete step ${idx + 1}`,
    kind: 'SELF_REPORTED' as const,
    evidenceFormat: null,
  }));
}

function makeValidDraft(
  overrides: Partial<CreateDraftMissionInput> = {},
): Mission {
  return createDraftMission(
    {
      id: 'mission-1',
      authorId: AUTHOR_ID,
      title: 'Two Towers Walk',
      presentation: 'Discover the medieval center.',
      category: 'URBAN',
      difficulty: 'MEDIUM',
      mode: 'ORDINARY',
      objectives: makeObjectives(2),
      ...overrides,
    },
    NOW,
    FIXED_OFFSET,
  );
}

describe('Mission domain rules (R02)', () => {
  describe('createDraftMission & structural validation', () => {
    it('creates a DRAFT mission with attemptsCount=0 and XP matching difficulty', () => {
      const mission = makeValidDraft({ difficulty: 'HARD', objectives: [] });
      expect(mission.status).toBe('DRAFT');
      expect(mission.attemptsCount).toBe(0);
      expect(mission.xp).toBe(200);
      expect(mission.publishedAt).toBeNull();
    });

    it('rejects an availabilityWindow where startsAt >= endsAt', () => {
      expect(() =>
        makeValidDraft({
          availabilityWindow: { startsAt: NOW, endsAt: NOW },
        }),
      ).toThrow(MissionValidationError);

      expect(() =>
        makeValidDraft({
          availabilityWindow: { startsAt: LATER, endsAt: NOW },
        }),
      ).toThrow(MissionValidationError);

      expect(() =>
        makeValidDraft({
          availabilityWindow: { startsAt: new Date('invalid'), endsAt: LATER },
        }),
      ).toThrow(MissionValidationError);
    });

    it('rejects inconsistent objective kind and evidenceFormat', () => {
      expect(() =>
        makeValidDraft({
          objectives: [
            {
              id: 'obj-1',
              order: 1,
              title: 'Photo proof',
              description: 'Take a photo',
              kind: 'EVIDENCE_REQUIRED',
              evidenceFormat: null,
            },
          ],
        }),
      ).toThrow(MissionValidationError);

      expect(() =>
        makeValidDraft({
          objectives: [
            {
              id: 'obj-1',
              order: 1,
              title: 'Self check',
              description: 'Mark done',
              kind: 'SELF_REPORTED',
              evidenceFormat: 'IMAGE',
            },
          ],
        }),
      ).toThrow(MissionValidationError);
    });
  });

  describe('publishMission (RD-01, RD-05, RD-16)', () => {
    it.each([
      { difficulty: 'EASY' as MissionDifficulty, expectedXp: 60 },
      { difficulty: 'MEDIUM' as MissionDifficulty, expectedXp: 120 },
      { difficulty: 'HARD' as MissionDifficulty, expectedXp: 200 },
    ])(
      'assigns fixed XP $expectedXp for $difficulty difficulty',
      ({ difficulty, expectedXp }) => {
        const published = publishMission(
          makeValidDraft({ difficulty }),
          AUTHOR_ID,
          LATER,
          FIXED_OFFSET,
        );
        expect(published.status).toBe('PUBLISHED');
        expect(published.xp).toBe(expectedXp);
        expect(published.publishedAt).toEqual(LATER);
      },
    );

    it.each([1, 10])('accepts %i objective(s) at boundary', (count) => {
      const published = publishMission(
        makeValidDraft({ objectives: makeObjectives(count) }),
        AUTHOR_ID,
        LATER,
        FIXED_OFFSET,
      );
      expect(published.objectives).toHaveLength(count);
    });

    it.each([0, 11])('rejects %i objectives outside [1..10]', (count) => {
      const draft = makeValidDraft({ objectives: makeObjectives(count) });
      expect(() =>
        publishMission(draft, AUTHOR_ID, LATER, FIXED_OFFSET),
      ).toThrow(MissionValidationError);
    });

    it.each([5, 240])(
      'accepts SECRET_TIMED durationMinutes=%i at boundary',
      (durationMinutes) => {
        const published = publishMission(
          makeValidDraft({
            mode: 'SECRET_TIMED',
            durationMinutes,
            location: BOLOGNA,
          }),
          AUTHOR_ID,
          LATER,
          FIXED_OFFSET,
        );

        expect(published.durationMinutes).toBe(durationMinutes);
        expect(published.approximateZone).not.toBeNull();
        const dist = haversineDistanceMeters(BOLOGNA, {
          lat: published.approximateZone!.centerLat,
          lng: published.approximateZone!.centerLng,
        });
        expect(dist).toBeGreaterThan(0);
        expect(dist).toBeLessThan(300);
      },
    );

    it.each([null, 4, 241, 15.5])(
      'rejects invalid SECRET_TIMED durationMinutes=%s',
      (durationMinutes) => {
        const draft = makeValidDraft({
          mode: 'SECRET_TIMED',
          durationMinutes,
        });
        expect(() =>
          publishMission(draft, AUTHOR_ID, LATER, FIXED_OFFSET),
        ).toThrow(MissionValidationError);
      },
    );

    it('rejects durationMinutes set on an ORDINARY mission', () => {
      const draft = makeValidDraft({ mode: 'ORDINARY', durationMinutes: 30 });
      expect(() =>
        publishMission(draft, AUTHOR_ID, LATER, FIXED_OFFSET),
      ).toThrow(MissionValidationError);
    });

    it('rejects publish by non-author or from non-DRAFT status', () => {
      const draft = makeValidDraft();
      expect(() => publishMission(draft, OTHER_USER_ID, LATER)).toThrow(
        ForbiddenMissionActionError,
      );
      const published = publishMission(draft, AUTHOR_ID, LATER);
      expect(() => publishMission(published, AUTHOR_ID, LATER)).toThrow(
        InvalidMissionTransitionError,
      );
    });
  });

  describe('updateMission (UC-02.2, A-01, RNF-02)', () => {
    it('allows author to update DRAFT and PUBLISHED with 0 attempts', () => {
      const draft = makeValidDraft();
      const updatedDraft = updateMission(
        draft,
        { title: 'Updated' },
        AUTHOR_ID,
        LATER,
      );
      expect(updatedDraft.title).toBe('Updated');

      const published = publishMission(updatedDraft, AUTHOR_ID, LATER);
      const updatedPublished = updateMission(
        published,
        { difficulty: 'HARD' },
        AUTHOR_ID,
        LATER,
      );
      expect(updatedPublished.xp).toBe(200);
    });

    it('recomputes approximateZone when secret mission loCATion changes', () => {
      const draft = makeValidDraft({
        mode: 'SECRET_TIMED',
        durationMinutes: 30,
        location: BOLOGNA,
      });
      const moved = updateMission(
        draft,
        { location: { lat: 45.4642, lng: 9.19 } },
        AUTHOR_ID,
        LATER,
        FIXED_OFFSET,
      );
      expect(moved.approximateZone).not.toEqual(draft.approximateZone);
      expect(moved.approximateZone).not.toBeNull();
    });

    it('prevents emptying a PUBLISHED mission with 0 attempts', () => {
      const published = publishMission(makeValidDraft(), AUTHOR_ID, LATER);
      expect(() =>
        updateMission(published, { objectives: [] }, AUTHOR_ID, LATER),
      ).toThrow(MissionValidationError);
    });

    it('rejects update on PUBLISHED mission with attemptsCount >= 1 (A-01)', () => {
      const published = publishMission(makeValidDraft(), AUTHOR_ID, LATER);
      const withAttempt: Mission = { ...published, attemptsCount: 1 };
      expect(() =>
        updateMission(withAttempt, { title: 'Too late' }, AUTHOR_ID, LATER),
      ).toThrow(MissionNotEditableError);
    });

    it('rejects update on WITHDRAWN/INVALIDATED or by non-author', () => {
      const published = publishMission(makeValidDraft(), AUTHOR_ID, LATER);
      expect(() =>
        updateMission(published, { title: 'Hijack' }, OTHER_USER_ID, LATER),
      ).toThrow(ForbiddenMissionActionError);

      const withdrawn = withdrawMission(published, AUTHOR_ID, LATER);
      expect(() =>
        updateMission(withdrawn, { title: 'No' }, AUTHOR_ID, LATER),
      ).toThrow(MissionNotEditableError);

      const invalidated = invalidateMission(
        withdrawn,
        ['admin'],
        'Spam',
        LATER,
      );
      expect(() =>
        updateMission(invalidated, { title: 'No' }, AUTHOR_ID, LATER),
      ).toThrow(MissionNotEditableError);
    });
  });

  describe('withdraw, invalidate and delete (RD-08, RD-09, A-09)', () => {
    it('withdraws only from PUBLISHED and only by author', () => {
      const draft = makeValidDraft();
      expect(() => withdrawMission(draft, AUTHOR_ID, LATER)).toThrow(
        InvalidMissionTransitionError,
      );

      const published = publishMission(draft, AUTHOR_ID, LATER);
      expect(() => withdrawMission(published, OTHER_USER_ID, LATER)).toThrow(
        ForbiddenMissionActionError,
      );

      const withdrawn = withdrawMission(published, AUTHOR_ID, LATER);
      expect(withdrawn.status).toBe('WITHDRAWN');
      expect(withdrawn.withdrawnAt).toEqual(LATER);
    });

    it('invalidates PUBLISHED or WITHDRAWN only by admin with non-empty reason', () => {
      const draft = makeValidDraft();
      expect(() => invalidateMission(draft, ['admin'], 'Bad', LATER)).toThrow(
        InvalidMissionTransitionError,
      );

      const published = publishMission(draft, AUTHOR_ID, LATER);
      expect(() =>
        invalidateMission(published, ['user'], 'Bad', LATER),
      ).toThrow(ForbiddenMissionActionError);
      expect(() =>
        invalidateMission(published, ['admin'], '   ', LATER),
      ).toThrow(MissionValidationError);

      const invalidated = invalidateMission(
        published,
        ['admin'],
        'Unsafe location',
        LATER,
      );
      expect(invalidated.status).toBe('INVALIDATED');
      expect(invalidated.invalidationReason).toBe('Unsafe location');
      expect(invalidated.invalidatedAt).toEqual(LATER);
    });

    it('allows physical delete only on DRAFT by author (A-09)', () => {
      const draft = makeValidDraft();
      expect(() => assertCanDeleteMission(draft, AUTHOR_ID)).not.toThrow();
      expect(() => assertCanDeleteMission(draft, OTHER_USER_ID)).toThrow(
        ForbiddenMissionActionError,
      );

      const published = publishMission(draft, AUTHOR_ID, LATER);
      expect(() => assertCanDeleteMission(published, AUTHOR_ID)).toThrow(
        InvalidMissionTransitionError,
      );
    });
  });
});
