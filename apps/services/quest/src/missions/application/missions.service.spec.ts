import { FakeClock } from '../../common/clock.js';
import { FakeIdGenerator } from '../../common/id-generator.js';
import {
  ForbiddenMissionActionError,
  InvalidMissionTransitionError,
  MissionNotFoundError,
} from '../domain/mission.errors.js';
import { InMemoryMissionRepository } from '../test/in-memory-mission.repository.js';
import { MissionsService } from './missions.service.js';

const AUTHOR_ID = 'author-1';
const OTHER_ID = 'user-2';
const BOLOGNA = { lat: 44.4949, lng: 11.3426 };
const FIXED_OFFSET = () => ({ bearingRad: Math.PI / 4, distanceMeters: 120 });

function createFixture() {
  const repository = new InMemoryMissionRepository();
  const clock = new FakeClock('2026-12-07T10:00:00.000Z');
  const ids = new FakeIdGenerator([
    'mission-1',
    'obj-1',
    'obj-2',
    'mission-2',
    'obj-3',
  ]);
  const service = new MissionsService(repository, clock, ids, FIXED_OFFSET);
  return { repository, clock, service };
}

describe('MissionsService (R02 use cases)', () => {
  it('creates, updates, publishes and serves a secret mission preview without leaking secrets', async () => {
    const { clock, service } = createFixture();

    const draft = await service.createDraft(AUTHOR_ID, {
      title: 'Secret Tower',
      presentation: 'Find the hidden clue.',
      category: 'MYSTERY',
      difficulty: 'HARD',
      mode: 'SECRET_TIMED',
      durationMinutes: 60,
      location: BOLOGNA,
      objectives: [
        {
          order: 1,
          title: 'HIDDEN_CLUE_TITLE',
          description: 'HIDDEN_CLUE_DESC',
          kind: 'SELF_REPORTED',
          evidenceFormat: null,
        },
      ],
    });

    expect(draft.id).toBe('mission-1');
    expect(draft.status).toBe('DRAFT');
    expect(draft.objectives[0].id).toBe('obj-1');

    // Draft must not be visible in public preview (UC-04.1 non-leakage).
    await expect(service.getPreview(draft.id)).rejects.toThrow(
      MissionNotFoundError,
    );

    clock.advanceBy(60_000);
    const published = await service.publish(draft.id, AUTHOR_ID);
    expect(published.status).toBe('PUBLISHED');
    expect(published.xp).toBe(200);
    expect(published.publishedAt).toBe('2026-12-07T10:01:00.000Z');

    const preview = await service.getPreview(draft.id);
    expect(preview.mode).toBe('SECRET_TIMED');
    expect(preview.objectivesCount).toBe(1);
    expect(preview).not.toHaveProperty('authorId');
    expect(JSON.stringify(preview)).not.toContain(AUTHOR_ID);
    expect(JSON.stringify(preview)).not.toContain('HIDDEN_CLUE_TITLE');
    expect(JSON.stringify(preview)).not.toContain(String(BOLOGNA.lat));
  });

  it('hides DRAFT, WITHDRAWN and INVALIDATED missions behind MissionNotFoundError in preview', async () => {
    const { service } = createFixture();
    const draft = await service.createDraft(AUTHOR_ID, {
      title: 'Walk',
      presentation: 'Simple walk',
      category: 'URBAN',
      difficulty: 'EASY',
      mode: 'ORDINARY',
      objectives: [
        {
          order: 1,
          title: 'Step 1',
          description: 'Walk 1 km',
          kind: 'SELF_REPORTED',
          evidenceFormat: null,
        },
      ],
    });

    await expect(service.getPreview(draft.id)).rejects.toThrow(
      MissionNotFoundError,
    );

    await service.publish(draft.id, AUTHOR_ID);
    await service.withdraw(draft.id, AUTHOR_ID);
    await expect(service.getPreview(draft.id)).rejects.toThrow(
      MissionNotFoundError,
    );

    await service.invalidate(draft.id, ['admin'], 'Closed trail');
    await expect(service.getPreview(draft.id)).rejects.toThrow(
      MissionNotFoundError,
    );
    await expect(service.getPreview('missing-id')).rejects.toThrow(
      MissionNotFoundError,
    );
  });

  it('enforces ownership and admin policy on getForAuthor and deleteDraft (RNF-02)', async () => {
    const { repository, service } = createFixture();
    const draft = await service.createDraft(AUTHOR_ID, {
      title: 'Draft',
      presentation: 'WIP',
      category: 'URBAN',
      difficulty: 'EASY',
      mode: 'ORDINARY',
    });

    await expect(
      service.getForAuthor(draft.id, OTHER_ID, ['user']),
    ).rejects.toThrow(ForbiddenMissionActionError);

    const asAuthor = await service.getForAuthor(draft.id, AUTHOR_ID, ['user']);
    expect(asAuthor.id).toBe(draft.id);

    const asAdmin = await service.getForAuthor(draft.id, OTHER_ID, ['admin']);
    expect(asAdmin.id).toBe(draft.id);

    await expect(service.deleteDraft(draft.id, OTHER_ID)).rejects.toThrow(
      ForbiddenMissionActionError,
    );
    await service.deleteDraft(draft.id, AUTHOR_ID);
    expect(repository.count()).toBe(0);
  });

  it('prevents physical deletion of a published mission (A-09)', async () => {
    const { repository, service } = createFixture();
    const draft = await service.createDraft(AUTHOR_ID, {
      title: 'Published',
      presentation: 'Ready',
      category: 'URBAN',
      difficulty: 'MEDIUM',
      mode: 'ORDINARY',
      objectives: [
        {
          order: 1,
          title: 'Step 1',
          description: 'Do it',
          kind: 'SELF_REPORTED',
          evidenceFormat: null,
        },
      ],
    });
    await service.publish(draft.id, AUTHOR_ID);

    await expect(service.deleteDraft(draft.id, AUTHOR_ID)).rejects.toThrow(
      InvalidMissionTransitionError,
    );
    expect(repository.count()).toBe(1);
  });

  it('emits quest.mission.published.v1 and .withdrawn.v1 with the save, and nothing for drafts or edits (manifesto §3)', async () => {
    const { repository, clock, service } = createFixture();
    const draft = await service.createDraft(AUTHOR_ID, {
      title: 'Walk',
      presentation: 'Simple walk',
      category: 'URBAN',
      difficulty: 'EASY',
      mode: 'ORDINARY',
      objectives: [
        {
          order: 1,
          title: 'Step 1',
          description: 'Walk 1 km',
          kind: 'SELF_REPORTED',
          evidenceFormat: null,
        },
      ],
    });
    await service.update(draft.id, AUTHOR_ID, { title: 'Longer walk' });
    expect(repository.events).toEqual([]);

    clock.advanceBy(60_000);
    await service.publish(draft.id, AUTHOR_ID);
    clock.advanceBy(60_000);
    await service.withdraw(draft.id, AUTHOR_ID);
    await service.invalidate(draft.id, ['admin'], 'Closed trail');

    expect(
      repository.events.map((event) => [
        event.definition.type,
        event.payload,
        event.occurredAt.toISOString(),
      ]),
    ).toEqual([
      [
        'quest.mission.published.v1',
        {
          missionId: 'mission-1',
          authorId: AUTHOR_ID,
          title: 'Longer walk',
          category: 'URBAN',
          difficulty: 'EASY',
          mode: 'ORDINARY',
          xp: expect.any(Number),
          publishedAt: '2026-12-07T10:01:00.000Z',
        },
        '2026-12-07T10:01:00.000Z',
      ],
      [
        'quest.mission.withdrawn.v1',
        {
          missionId: 'mission-1',
          authorId: AUTHOR_ID,
          withdrawnAt: '2026-12-07T10:02:00.000Z',
        },
        '2026-12-07T10:02:00.000Z',
      ],
    ]);
  });
});

describe('MissionsService.listPublished (R03)', () => {
  function createDiscoveryFixture() {
    let counter = 0;
    const repository = new InMemoryMissionRepository();
    const clock = new FakeClock('2026-12-07T10:00:00.000Z');
    const ids = { next: () => `id-${++counter}` };
    const service = new MissionsService(repository, clock, ids, FIXED_OFFSET);
    return { clock, service };
  }

  const baseObjective = {
    order: 1,
    title: 'SECRET_OBJECTIVE_KEYWORD',
    description: 'Do the task',
    kind: 'SELF_REPORTED' as const,
    evidenceFormat: null,
  };

  it('lists only PUBLISHED missions without leaking secret objectives or exact location', async () => {
    const { clock, service } = createDiscoveryFixture();

    const draft = await service.createDraft(AUTHOR_ID, {
      title: 'Unpublished Draft',
      presentation: 'Draft only',
      category: 'URBAN',
      difficulty: 'EASY',
      mode: 'ORDINARY',
      objectives: [baseObjective],
    });
    const secret = await service.createDraft(AUTHOR_ID, {
      title: 'Secret Castle',
      presentation: 'Find the hidden tower',
      category: 'MYSTERY',
      difficulty: 'HARD',
      mode: 'SECRET_TIMED',
      durationMinutes: 45,
      location: BOLOGNA,
      objectives: [baseObjective],
    });
    const withdrawn = await service.createDraft(AUTHOR_ID, {
      title: 'Withdrawn Walk',
      presentation: 'No longer active',
      category: 'URBAN',
      difficulty: 'EASY',
      mode: 'ORDINARY',
      objectives: [baseObjective],
    });
    const invalidated = await service.createDraft(AUTHOR_ID, {
      title: 'Invalidated Mission',
      presentation: 'Removed by admin',
      category: 'URBAN',
      difficulty: 'EASY',
      mode: 'ORDINARY',
      objectives: [baseObjective],
    });

    await service.publish(secret.id, AUTHOR_ID);
    clock.advanceBy(1_000);
    await service.publish(withdrawn.id, AUTHOR_ID);
    await service.withdraw(withdrawn.id, AUTHOR_ID);
    clock.advanceBy(1_000);
    await service.publish(invalidated.id, AUTHOR_ID);
    await service.invalidate(invalidated.id, ['admin'], 'Invalid');

    const page = await service.listPublished({
      availability: 'ALL',
      limit: 20,
      offset: 0,
    });

    expect(page.total).toBe(1);
    expect(page.items).toHaveLength(1);
    expect(page.items[0].id).toBe(secret.id);
    expect(page.items[0].id).not.toBe(draft.id);
    expect(page.items[0]).not.toHaveProperty('authorId');
    expect(page.items[0]).not.toHaveProperty('objectives');
    expect(page.items[0]).not.toHaveProperty('location');
    expect(JSON.stringify(page.items[0])).not.toContain(AUTHOR_ID);
    if (page.items[0].mode === 'SECRET_TIMED') {
      expect(page.items[0].approximateZone).not.toBeNull();
    }
  });

  it('filters by q (without matching secret objectives), category, mode, difficulty and hasLocation', async () => {
    const { clock, service } = createDiscoveryFixture();

    const secretLocated = await service.createDraft(AUTHOR_ID, {
      title: 'Torino Mystery',
      presentation: 'Walk through the ancient arches',
      category: 'MYSTERY',
      difficulty: 'HARD',
      mode: 'SECRET_TIMED',
      durationMinutes: 30,
      location: BOLOGNA,
      objectives: [baseObjective],
    });
    const ordinaryNoLocation = await service.createDraft(AUTHOR_ID, {
      title: 'Home Puzzle',
      presentation: 'Solve from your desk',
      category: 'LOGIC',
      difficulty: 'EASY',
      mode: 'ORDINARY',
      objectives: [baseObjective],
    });

    await service.publish(secretLocated.id, AUTHOR_ID);
    clock.advanceBy(1_000);
    await service.publish(ordinaryNoLocation.id, AUTHOR_ID);

    // Keyword matches title/presentation case-insensitively, never secret objectives (RNF-03).
    const byTitle = await service.listPublished({
      q: 'torino',
      availability: 'ALL',
      limit: 20,
      offset: 0,
    });
    expect(byTitle.items.map((m) => m.id)).toEqual([secretLocated.id]);

    const bySecretObjective = await service.listPublished({
      q: 'SECRET_OBJECTIVE_KEYWORD',
      availability: 'ALL',
      limit: 20,
      offset: 0,
    });
    expect(bySecretObjective.total).toBe(0);

    const byFilters = await service.listPublished({
      category: 'mystery',
      mode: 'SECRET_TIMED',
      difficulty: 'HARD',
      hasLocation: true,
      availability: 'ALL',
      limit: 20,
      offset: 0,
    });
    expect(byFilters.items.map((m) => m.id)).toEqual([secretLocated.id]);

    const withoutLocation = await service.listPublished({
      hasLocation: false,
      availability: 'ALL',
      limit: 20,
      offset: 0,
    });
    expect(withoutLocation.items.map((m) => m.id)).toEqual([
      ordinaryNoLocation.id,
    ]);
  });

  it('filters by availability window respecting A-03 boundary (t = endsAt is ENDED)', async () => {
    const { service } = createDiscoveryFixture();

    // clock is at 2026-12-07T10:00:00.000Z
    const availableNow = await service.createDraft(AUTHOR_ID, {
      title: 'Starts exactly now',
      presentation: 'Open now',
      category: 'URBAN',
      difficulty: 'EASY',
      mode: 'ORDINARY',
      availabilityWindow: {
        startsAt: '2026-12-07T10:00:00.000Z',
        endsAt: '2026-12-07T12:00:00.000Z',
      },
      objectives: [baseObjective],
    });
    const endedAtBoundary = await service.createDraft(AUTHOR_ID, {
      title: 'Ends exactly now',
      presentation: 'Closed at boundary',
      category: 'URBAN',
      difficulty: 'EASY',
      mode: 'ORDINARY',
      availabilityWindow: {
        startsAt: '2026-12-07T08:00:00.000Z',
        endsAt: '2026-12-07T10:00:00.000Z',
      },
      objectives: [baseObjective],
    });
    const upcoming = await service.createDraft(AUTHOR_ID, {
      title: 'Starts later',
      presentation: 'Future mission',
      category: 'URBAN',
      difficulty: 'EASY',
      mode: 'ORDINARY',
      availabilityWindow: {
        startsAt: '2026-12-07T10:00:01.000Z',
        endsAt: null,
      },
      objectives: [baseObjective],
    });

    await service.publish(availableNow.id, AUTHOR_ID);
    await service.publish(endedAtBoundary.id, AUTHOR_ID);
    await service.publish(upcoming.id, AUTHOR_ID);

    const available = await service.listPublished({
      availability: 'AVAILABLE',
      limit: 20,
      offset: 0,
    });
    expect(available.items.map((m) => m.id)).toEqual([availableNow.id]);

    const ended = await service.listPublished({
      availability: 'ENDED',
      limit: 20,
      offset: 0,
    });
    expect(ended.items.map((m) => m.id)).toEqual([endedAtBoundary.id]);

    const future = await service.listPublished({
      availability: 'UPCOMING',
      limit: 20,
      offset: 0,
    });
    expect(future.items.map((m) => m.id)).toEqual([upcoming.id]);
  });

  it('paginates newest-published first with limit and offset while preserving total', async () => {
    const { clock, service } = createDiscoveryFixture();
    const publishedIds: string[] = [];

    for (let i = 1; i <= 3; i++) {
      const m = await service.createDraft(AUTHOR_ID, {
        title: `Mission ${i}`,
        presentation: `Desc ${i}`,
        category: 'URBAN',
        difficulty: 'EASY',
        mode: 'ORDINARY',
        objectives: [baseObjective],
      });
      clock.advanceBy(1_000);
      await service.publish(m.id, AUTHOR_ID);
      publishedIds.push(m.id);
    }

    const firstPage = await service.listPublished({
      availability: 'ALL',
      limit: 2,
      offset: 0,
    });
    expect(firstPage.total).toBe(3);
    expect(firstPage.items.map((m) => m.id)).toEqual([
      publishedIds[2],
      publishedIds[1],
    ]);

    const secondPage = await service.listPublished({
      availability: 'ALL',
      limit: 2,
      offset: 2,
    });
    expect(secondPage.total).toBe(3);
    expect(secondPage.items.map((m) => m.id)).toEqual([publishedIds[0]]);
  });
});
