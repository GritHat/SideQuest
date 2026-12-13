import {
  InvalidEventError,
  parseEnvelope,
  readEvent,
  type Producer,
} from '@sidequest/messaging/envelope';
import {
  IDENTITY_EVENTS_V1,
  identityUserProfileChangedV1,
  identityUserRegisteredV1,
  identityUserStatusChangedV1,
  QUEST_EVENTS_V1,
  questAttemptAcceptedV1,
  questAttemptFinishedV1,
  questAttemptInvalidatedV1,
  questEvidenceReviewedV1,
  questMissionPublishedV1,
  questMissionWithdrawnV1,
} from './index.js';

const NOW = '2026-12-07T10:00:00.000Z';
const ID_1 = '0193a5b0-7c1e-7000-8000-000000000001';
const ID_2 = '0193a5b0-7c1e-7000-8000-000000000002';
const ID_3 = '0193a5b0-7c1e-7000-8000-000000000003';
const ID_4 = '0193a5b0-7c1e-7000-8000-000000000004';
const ID_5 = '0193a5b0-7c1e-7000-8000-000000000005';
const ID_6 = '0193a5b0-7c1e-7000-8000-000000000006';

function wrap(producer: Producer, type: string, payload: unknown) {
  return parseEnvelope({
    eventId: ID_1,
    type,
    occurredAt: NOW,
    producer,
    aggregateId: ID_2,
    aggregateVersion: 1,
    correlationId: 'req-123',
    payload,
  });
}

describe('v1 event catalog (manifesto §3)', () => {
  it('exposes the exact 9 v1 event types from the manifesto catalog', () => {
    const allTypes = [...IDENTITY_EVENTS_V1, ...QUEST_EVENTS_V1].map(
      (def) => def.type,
    );
    expect(allTypes).toEqual([
      'identity.user.registered.v1',
      'identity.user.profile-changed.v1',
      'identity.user.status-changed.v1',
      'quest.mission.published.v1',
      'quest.mission.withdrawn.v1',
      'quest.attempt.accepted.v1',
      'quest.attempt.finished.v1',
      'quest.attempt.invalidated.v1',
      'quest.evidence.reviewed.v1',
    ]);
  });
});

describe('identity v1 events', () => {
  it('validates registered, profile-changed and status-changed via readEvent', () => {
    const registered = readEvent(
      identityUserRegisteredV1,
      wrap('identity', 'identity.user.registered.v1', {
        userId: ID_2,
        username: 'explorer_one',
        registeredAt: NOW,
      }),
    );
    expect(registered?.payload.username).toBe('explorer_one');

    const profileChanged = readEvent(
      identityUserProfileChangedV1,
      wrap('identity', 'identity.user.profile-changed.v1', {
        userId: ID_2,
        username: 'renamed_one',
        changedAt: NOW,
      }),
    );
    expect(profileChanged?.payload.username).toBe('renamed_one');

    const statusChanged = readEvent(
      identityUserStatusChangedV1,
      wrap('identity', 'identity.user.status-changed.v1', {
        userId: ID_2,
        status: 'SUSPENDED',
        changedAt: NOW,
      }),
    );
    expect(statusChanged?.payload.status).toBe('SUSPENDED');
  });

  it.each([
    ['email', { email: 'ada@sidequest.test' }],
    ['password', { password: 'secret' }],
    ['passwordHash', { passwordHash: '$argon2id$...' }],
    ['token', { token: 'refresh-tok' }],
    ['firstName', { firstName: 'Ada' }],
    ['lastName', { lastName: 'Lovelace' }],
  ])(
    'rejects %s in identity events (manifesto §3, A-07, RNF-05)',
    (_label, forbidden) => {
      const envelope = wrap('identity', 'identity.user.registered.v1', {
        userId: ID_2,
        username: 'explorer_one',
        registeredAt: NOW,
        ...forbidden,
      });
      expect(() => readEvent(identityUserRegisteredV1, envelope)).toThrow(
        InvalidEventError,
      );
    },
  );
});

describe('quest v1 events', () => {
  it('validates all 6 quest events via readEvent', () => {
    const published = readEvent(
      questMissionPublishedV1,
      wrap('quest', 'quest.mission.published.v1', {
        missionId: ID_2,
        authorId: ID_3,
        title: 'Two Towers',
        category: 'URBAN',
        difficulty: 'MEDIUM',
        mode: 'SECRET_TIMED',
        xp: 120,
        publishedAt: NOW,
      }),
    );
    expect(published?.payload.xp).toBe(120);

    const withdrawn = readEvent(
      questMissionWithdrawnV1,
      wrap('quest', 'quest.mission.withdrawn.v1', {
        missionId: ID_2,
        authorId: ID_3,
        withdrawnAt: NOW,
      }),
    );
    expect(withdrawn?.payload.missionId).toBe(ID_2);

    const accepted = readEvent(
      questAttemptAcceptedV1,
      wrap('quest', 'quest.attempt.accepted.v1', {
        attemptId: ID_2,
        missionId: ID_3,
        missionTitle: 'Two Towers',
        explorerId: ID_4,
        authorId: ID_5,
        acceptedAt: NOW,
        deadline: '2026-12-07T10:30:00.000Z',
      }),
    );
    expect(accepted?.payload.deadline).toBe('2026-12-07T10:30:00.000Z');
    expect(accepted?.payload.missionTitle).toBe('Two Towers');

    const finished = readEvent(
      questAttemptFinishedV1,
      wrap('quest', 'quest.attempt.finished.v1', {
        attemptId: ID_2,
        missionId: ID_3,
        missionTitle: 'Two Towers',
        explorerId: ID_4,
        authorId: ID_5,
        outcome: 'SUCCEEDED',
        category: 'URBAN',
        mode: 'SECRET_TIMED',
        xp: 120,
        durationMs: 420_000,
        finishedAt: NOW,
      }),
    );
    expect(finished?.payload.outcome).toBe('SUCCEEDED');
    expect(finished?.payload.authorId).toBe(ID_5);
    expect(finished?.payload.missionTitle).toBe('Two Towers');

    const invalidated = readEvent(
      questAttemptInvalidatedV1,
      wrap('quest', 'quest.attempt.invalidated.v1', {
        attemptId: ID_2,
        missionId: ID_3,
        explorerId: ID_4,
        revokedXp: 120,
        reason: 'Mission removed by admin',
        invalidatedAt: NOW,
      }),
    );
    expect(invalidated?.payload.revokedXp).toBe(120);

    const reviewed = readEvent(
      questEvidenceReviewedV1,
      wrap('quest', 'quest.evidence.reviewed.v1', {
        evidenceId: ID_2,
        attemptId: ID_3,
        missionId: ID_4,
        missionTitle: 'Two Towers',
        objectiveId: ID_5,
        explorerId: ID_6,
        reviewerId: ID_1,
        decision: 'APPROVED',
        feedback: null,
        reviewedAt: NOW,
      }),
    );
    expect(reviewed?.payload.decision).toBe('APPROVED');
    expect(reviewed?.payload.missionTitle).toBe('Two Towers');
  });

  it('enforces XP consistency on quest.attempt.finished.v1 (A-05, A-08)', () => {
    const base = {
      attemptId: ID_2,
      missionId: ID_3,
      missionTitle: 'Two Towers',
      explorerId: ID_4,
      authorId: ID_5,
      category: 'URBAN',
      mode: 'ORDINARY',
      durationMs: 60_000,
      finishedAt: NOW,
    };

    // ABANDONED and EXPIRED must grant 0 XP
    expect(
      readEvent(
        questAttemptFinishedV1,
        wrap('quest', 'quest.attempt.finished.v1', {
          ...base,
          outcome: 'ABANDONED',
          xp: 0,
        }),
      )?.payload.xp,
    ).toBe(0);

    expect(() =>
      readEvent(
        questAttemptFinishedV1,
        wrap('quest', 'quest.attempt.finished.v1', {
          ...base,
          outcome: 'ABANDONED',
          xp: 60,
        }),
      ),
    ).toThrow(InvalidEventError);

    expect(() =>
      readEvent(
        questAttemptFinishedV1,
        wrap('quest', 'quest.attempt.finished.v1', {
          ...base,
          outcome: 'EXPIRED',
          xp: 60,
        }),
      ),
    ).toThrow(InvalidEventError);

    // SUCCEEDED must grant positive XP
    expect(() =>
      readEvent(
        questAttemptFinishedV1,
        wrap('quest', 'quest.attempt.finished.v1', {
          ...base,
          outcome: 'SUCCEEDED',
          xp: 0,
        }),
      ),
    ).toThrow(InvalidEventError);
  });

  it('requires authorId on finished and missionTitle on notification-driving events (A-05, UC-04.3)', () => {
    expect(() =>
      readEvent(
        questAttemptFinishedV1,
        wrap('quest', 'quest.attempt.finished.v1', {
          attemptId: ID_2,
          missionId: ID_3,
          missionTitle: 'Two Towers',
          explorerId: ID_4,
          outcome: 'ABANDONED',
          category: 'URBAN',
          mode: 'ORDINARY',
          xp: 0,
          durationMs: 60_000,
          finishedAt: NOW,
        }),
      ),
    ).toThrow(InvalidEventError);

    expect(() =>
      readEvent(
        questAttemptAcceptedV1,
        wrap('quest', 'quest.attempt.accepted.v1', {
          attemptId: ID_2,
          missionId: ID_3,
          explorerId: ID_4,
          authorId: ID_5,
          acceptedAt: NOW,
          deadline: null,
        }),
      ),
    ).toThrow(InvalidEventError);

    expect(() =>
      readEvent(
        questEvidenceReviewedV1,
        wrap('quest', 'quest.evidence.reviewed.v1', {
          evidenceId: ID_2,
          attemptId: ID_3,
          missionId: ID_4,
          objectiveId: ID_5,
          explorerId: ID_6,
          reviewerId: ID_1,
          decision: 'APPROVED',
          feedback: null,
          reviewedAt: NOW,
        }),
      ),
    ).toThrow(InvalidEventError);
  });

  it.each([
    ['secret objectives', { objectives: [{ title: 'Hidden clue' }] }],
    ['exact location', { location: { lat: 44.4949, lng: 11.3426 } }],
    ['email', { email: 'author@sidequest.test' }],
  ])(
    'rejects %s in quest.mission.published.v1 (manifesto §0.4, §3, RNF-03)',
    (_label, forbidden) => {
      const envelope = wrap('quest', 'quest.mission.published.v1', {
        missionId: ID_2,
        authorId: ID_3,
        title: 'Two Towers',
        category: 'URBAN',
        difficulty: 'MEDIUM',
        mode: 'SECRET_TIMED',
        xp: 120,
        publishedAt: NOW,
        ...forbidden,
      });
      expect(() => readEvent(questMissionPublishedV1, envelope)).toThrow(
        InvalidEventError,
      );
    },
  );
});
