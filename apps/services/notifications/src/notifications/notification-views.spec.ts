import type { PrismaUserProfileRepository } from '../user-profiles/prisma-user-profile.repository.js';
import type { Notification } from './notification.js';
import { NotificationViews } from './notification-views.js';

const EXPLORER = '0193a5b0-0000-7000-8000-000000000001';
const AUTHOR = '0193a5b0-0000-7000-8000-000000000002';
const GONE = '0193a5b0-0000-7000-8000-000000000003';

const notification = (payload: Record<string, unknown>): Notification => ({
  id: '0193a5b0-0000-7000-8000-0000000000aa',
  recipientId: AUTHOR,
  type: 'attempt.accepted',
  payload,
  createdAt: new Date('2026-12-12T10:00:00.000Z'),
  readAt: null,
});

describe('NotificationViews', () => {
  const known: Record<string, string> = {
    [EXPLORER]: 'esploratrice',
    [AUTHOR]: 'autore',
  };
  const lookups: string[][] = [];
  const views = new NotificationViews({
    nicknames: async (ids: readonly string[]) => {
      lookups.push([...ids]);
      return new Map(ids.map((id) => [id, known[id] ?? null]));
    },
  } as unknown as PrismaUserProfileRepository);

  beforeEach(() => (lookups.length = 0));

  it('adds the nicknames of the users the payload mentions, with one lookup', async () => {
    const [first, second] = await views.render([
      notification({ explorerId: EXPLORER, missionId: 'm' }),
      notification({ explorerId: GONE, authorId: AUTHOR }),
    ]);

    expect(first.users).toEqual({ [EXPLORER]: 'esploratrice' });
    // A deleted account (RD-12) or one not projected yet is null: the SPA shows "utente eliminato".
    expect(second.users).toEqual({ [GONE]: null, [AUTHOR]: 'autore' });
    expect(lookups).toEqual([[EXPLORER, GONE, AUTHOR]]);
  });

  it('leaves users empty when the payload mentions nobody, and ignores non-string ids', async () => {
    const [view] = await views.render([
      notification({ xp: 120, explorerId: 42 }),
    ]);
    expect(view.users).toEqual({});
  });
});
