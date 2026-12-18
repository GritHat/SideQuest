import type { Mission } from '../domain/mission.js';
import {
  createDraftMission,
  publishMission,
} from '../domain/mission.lifecycle.js';
import {
  createMissionInputSchema,
  invalidateMissionInputSchema,
  MAX_CATEGORY_LENGTH,
  MAX_EQUIPMENT_NOTES_LENGTH,
  MAX_INVALIDATION_REASON_LENGTH,
  MAX_OBJECTIVE_DESCRIPTION_LENGTH,
  MAX_OBJECTIVE_TITLE_LENGTH,
  MAX_PRESENTATION_LENGTH,
  MAX_TITLE_LENGTH,
  objectiveInputSchema,
  toMissionAuthorView,
  toMissionPublicView,
  updateMissionInputSchema,
} from './mission.schemas.js';

const NOW = new Date('2026-12-07T10:00:00.000Z');
const EXACT_LOCATION = { lat: 44.4949123, lng: 11.3426789 };
const FIXED_OFFSET = () => ({ bearingRad: Math.PI / 2, distanceMeters: 150 });

function makeSecretPublishedMission(): Mission {
  const draft = createDraftMission(
    {
      id: 'mission-secret-1',
      authorId: 'author-1',
      title: 'Midnight Cipher',
      presentation: 'A timed mystery around the old square.',
      category: 'MYSTERY',
      difficulty: 'HARD',
      mode: 'SECRET_TIMED',
      durationMinutes: 45,
      location: EXACT_LOCATION,
      equipmentNotes: 'Bring a flashlight',
      objectives: [
        {
          id: 'obj-1',
          order: 1,
          title: 'SECRET_OBJECTIVE_ALPHA',
          description: 'Look under the red arch of Palazzo dAccursio',
          kind: 'EVIDENCE_REQUIRED',
          evidenceFormat: 'IMAGE',
        },
      ],
    },
    NOW,
    FIXED_OFFSET,
  );
  return publishMission(draft, 'author-1', NOW, FIXED_OFFSET);
}

describe('mission.schemas (RNF-03 / A-22)', () => {
  it('strips objectives and exact location from MissionPublicView for SECRET_TIMED missions', () => {
    const mission = makeSecretPublishedMission();
    const view = toMissionPublicView(mission);
    const serialized = JSON.stringify(view);

    expect(view.mode).toBe('SECRET_TIMED');
    expect(view.objectivesCount).toBe(1);
    expect('authorId' in view).toBe(false);
    expect('objectives' in view).toBe(false);
    expect('location' in view).toBe(false);
    if (view.mode === 'SECRET_TIMED') {
      expect(view.approximateZone?.radiusMeters).toBe(300);
    }

    expect(serialized).not.toContain('author-1');
    expect(serialized).not.toContain('SECRET_OBJECTIVE_ALPHA');
    expect(serialized).not.toContain('Palazzo dAccursio');
    expect(serialized).not.toContain(String(EXACT_LOCATION.lat));
    expect(serialized).not.toContain(String(EXACT_LOCATION.lng));
  });

  it('includes objectives and exact location in MissionPublicView for ORDINARY missions', () => {
    const draft = createDraftMission(
      {
        id: 'mission-ord-1',
        authorId: 'author-1',
        title: 'Public Park Tour',
        presentation: 'A relaxing walk.',
        category: 'NATURE',
        difficulty: 'EASY',
        mode: 'ORDINARY',
        location: EXACT_LOCATION,
        objectives: [
          {
            id: 'obj-1',
            order: 1,
            title: 'Reach the fountain',
            description: 'Check in at the main fountain.',
            kind: 'SELF_REPORTED',
            evidenceFormat: null,
          },
        ],
      },
      NOW,
    );
    const mission = publishMission(draft, 'author-1', NOW);

    const view = toMissionPublicView(mission);
    expect(view.mode).toBe('ORDINARY');
    expect('authorId' in view).toBe(false);
    expect(JSON.stringify(view)).not.toContain('author-1');
    if (view.mode === 'ORDINARY') {
      expect(view.location).toEqual(EXACT_LOCATION);
      expect(view.objectives).toHaveLength(1);
      expect(view.objectives[0].title).toBe('Reach the fountain');
    }
  });

  it('exposes full objectives, exact location and audit fields in MissionAuthorView', () => {
    const mission = makeSecretPublishedMission();
    const authorView = toMissionAuthorView(mission);

    expect(authorView.authorId).toBe('author-1');
    expect(authorView.location).toEqual(EXACT_LOCATION);
    expect(authorView.approximateZone?.radiusMeters).toBe(300);
    expect(authorView.objectives).toHaveLength(1);
    expect(authorView.objectives[0].title).toBe('SECRET_OBJECTIVE_ALPHA');
    expect(authorView.attemptsCount).toBe(0);
    expect(authorView.publishedAt).toBe(NOW.toISOString());
  });

  it('validates create, update and invalidate input DTOs with bounds and strict mode', () => {
    const validObjective = {
      order: 1,
      title: 'Reach the square',
      description: 'Walk to Piazza Maggiore',
      kind: 'SELF_REPORTED' as const,
      evidenceFormat: null,
    };

    expect(
      createMissionInputSchema.safeParse({
        title: 'Valid title',
        difficulty: 'EASY',
        mode: 'ORDINARY',
        location: { lat: 95, lng: 0 },
      }).success,
    ).toBe(false);

    // Title is required and non-blank on create, and non-blank when sent on update.
    expect(
      createMissionInputSchema.safeParse({
        difficulty: 'EASY',
        mode: 'ORDINARY',
      }).success,
    ).toBe(false);
    expect(
      createMissionInputSchema.safeParse({
        title: '   ',
        difficulty: 'EASY',
        mode: 'ORDINARY',
      }).success,
    ).toBe(false);
    expect(updateMissionInputSchema.safeParse({ title: '   ' }).success).toBe(
      false,
    );
    expect(
      updateMissionInputSchema.safeParse({ presentation: 'Updated bio' })
        .success,
    ).toBe(true);

    // Unknown fields and client-supplied objective IDs must be rejected (.strict()).
    expect(
      createMissionInputSchema.safeParse({
        title: 'Valid title',
        difficulty: 'EASY',
        mode: 'ORDINARY',
        unexpectedField: true,
      }).success,
    ).toBe(false);
    expect(
      updateMissionInputSchema.safeParse({
        title: 'Valid',
        unexpectedField: true,
      }).success,
    ).toBe(false);
    expect(
      objectiveInputSchema.safeParse({
        ...validObjective,
        id: 'not-a-uuid',
      }).success,
    ).toBe(false);
    expect(
      invalidateMissionInputSchema.safeParse({
        reason: 'Policy violation',
        extra: 1,
      }).success,
    ).toBe(false);

    // Length, array size and duration bounds.
    expect(
      createMissionInputSchema.safeParse({
        title: 'a'.repeat(MAX_TITLE_LENGTH + 1),
        difficulty: 'EASY',
        mode: 'ORDINARY',
      }).success,
    ).toBe(false);
    expect(
      createMissionInputSchema.safeParse({
        title: 'Valid title',
        difficulty: 'EASY',
        mode: 'ORDINARY',
        presentation: 'a'.repeat(MAX_PRESENTATION_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(
      createMissionInputSchema.safeParse({
        title: 'Valid title',
        difficulty: 'EASY',
        mode: 'ORDINARY',
        category: 'a'.repeat(MAX_CATEGORY_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(
      createMissionInputSchema.safeParse({
        title: 'Valid title',
        difficulty: 'EASY',
        mode: 'ORDINARY',
        equipmentNotes: 'a'.repeat(MAX_EQUIPMENT_NOTES_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(
      createMissionInputSchema.safeParse({
        title: 'Valid title',
        difficulty: 'EASY',
        mode: 'ORDINARY',
        objectives: Array.from({ length: 11 }, (_, i) => ({
          ...validObjective,
          order: i + 1,
        })),
      }).success,
    ).toBe(false);
    expect(
      createMissionInputSchema.safeParse({
        title: 'Valid title',
        difficulty: 'EASY',
        mode: 'SECRET_TIMED',
        durationMinutes: 0,
      }).success,
    ).toBe(false);
    expect(
      createMissionInputSchema.safeParse({
        title: 'Valid title',
        difficulty: 'EASY',
        mode: 'SECRET_TIMED',
        durationMinutes: 241,
      }).success,
    ).toBe(false);
    expect(
      objectiveInputSchema.safeParse({
        ...validObjective,
        title: 'a'.repeat(MAX_OBJECTIVE_TITLE_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(
      objectiveInputSchema.safeParse({
        ...validObjective,
        description: 'a'.repeat(MAX_OBJECTIVE_DESCRIPTION_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(
      invalidateMissionInputSchema.safeParse({
        reason: 'a'.repeat(MAX_INVALIDATION_REASON_LENGTH + 1),
      }).success,
    ).toBe(false);

    expect(
      invalidateMissionInputSchema.safeParse({ reason: '   ' }).success,
    ).toBe(false);
    expect(
      invalidateMissionInputSchema.safeParse({ reason: 'Policy violation' })
        .success,
    ).toBe(true);
    expect(
      createMissionInputSchema.safeParse({
        title: 'Valid title',
        difficulty: 'MEDIUM',
        mode: 'SECRET_TIMED',
        durationMinutes: 30,
        objectives: [validObjective],
      }).success,
    ).toBe(true);
  });
});
