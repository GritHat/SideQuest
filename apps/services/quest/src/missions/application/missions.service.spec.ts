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
