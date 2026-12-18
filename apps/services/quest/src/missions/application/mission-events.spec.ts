import {
  questMissionPublishedV1,
  questMissionWithdrawnV1,
} from '@sidequest/contracts';

import {
  createDraftMission,
  publishMission,
  withdrawMission,
} from '../domain/mission.lifecycle.js';
import { missionPublished, missionWithdrawn } from './mission-events.js';

const AUTHOR = '0193a7c0-0000-7000-8000-000000000001';

function draft() {
  return createDraftMission(
    {
      id: '0193a7c0-0000-7000-8000-000000000002',
      authorId: AUTHOR,
      title: 'Torino by night',
      presentation: 'SECRET_PRESENTATION',
      category: 'URBAN',
      difficulty: 'MEDIUM',
      mode: 'SECRET_TIMED',
      durationMinutes: 60,
      location: { lat: 45.0703, lng: 7.6869 },
      objectives: [
        {
          id: '0193a7c0-0000-7000-8000-000000000003',
          order: 1,
          title: 'SECRET_OBJECTIVE',
          description: 'SECRET_DESCRIPTION',
          kind: 'SELF_REPORTED',
          evidenceFormat: null,
        },
      ],
    },
    new Date('2026-12-07T10:00:00.000Z'),
    () => ({ bearingRad: 0, distanceMeters: 100 }),
  );
}

describe('mission events', () => {
  it('builds a published event that satisfies the v1 contract and carries no secret', () => {
    const published = publishMission(
      draft(),
      AUTHOR,
      new Date('2026-12-07T10:01:00.000Z'),
    );
    const event = missionPublished(published);

    expect(event.definition).toBe(questMissionPublishedV1);
    expect(event.occurredAt).toEqual(published.publishedAt);
    // The adapter parses with the same strict schema before writing the row.
    expect(questMissionPublishedV1.payload.parse(event.payload)).toEqual(
      event.payload,
    );
    const json = JSON.stringify(event.payload);
    for (const secret of [
      'SECRET_PRESENTATION',
      'SECRET_OBJECTIVE',
      'SECRET_DESCRIPTION',
      '45.0703',
    ]) {
      expect(json).not.toContain(secret);
    }
  });

  it('builds a withdrawn event that satisfies the v1 contract', () => {
    const published = publishMission(
      draft(),
      AUTHOR,
      new Date('2026-12-07T10:01:00.000Z'),
    );
    const withdrawn = withdrawMission(
      published,
      AUTHOR,
      new Date('2026-12-07T11:00:00.000Z'),
    );
    const event = missionWithdrawn(withdrawn);

    expect(questMissionWithdrawnV1.payload.parse(event.payload)).toEqual({
      missionId: withdrawn.id,
      authorId: AUTHOR,
      withdrawnAt: '2026-12-07T11:00:00.000Z',
    });
  });

  it('refuses a mission that never reached the state', () => {
    expect(() => missionPublished(draft())).toThrow(/has no publishedAt/);
  });
});
