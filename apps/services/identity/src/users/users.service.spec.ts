import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { TokenService } from '@nestjs/authentication';
import { UserStatus } from '@prisma/client';

import type { User } from './user.js';
import type { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

const user = (id: string, roles: User['roles'] = ['user']): User => ({
  id, username: id, email: `${id}@x.it`, firstName: null, lastName: null, emailVerified: false, status: 'ACTIVE', roles,
});
const admin = user('admin', ['admin']);
const alice = user('alice');
const bob = user('bob');

function setup(existing: User[] = [alice, bob, admin]) {
  const repo = {
    findById: vi.fn(async (id: string) => existing.find((u) => u.id === id) ?? null),
    deleteUserById: vi.fn(),
    updateStatus: vi.fn(async (id: string, status: UserStatus) => ({ ...existing.find((u) => u.id === id)!, status })),
    findByUsername: vi.fn(async (username: string) => existing.find((u) => u.username === username) ?? null),
    updateRole: vi.fn(async (id: string, role: User['roles'][number]) => ({ ...existing.find((u) => u.id === id)!, roles: [role] })),
    search: vi.fn(async () => ({ items: existing, total: existing.length })),
    updateProfile: vi.fn(async (id: string, changes: Partial<User>) => ({ ...existing.find((u) => u.id === id)!, ...changes })),
  };
  const tokens = { revokeAll: vi.fn() };
  const service = new UsersService(repo as unknown as UsersRepository, tokens as unknown as TokenService);
  return { service, repo, tokens };
}

describe('UsersService.deleteUserById(id, actor)', () => {
  it.each([
    ['an admin deletes another user', 'bob', admin],
    ['a user deletes their own account', 'alice', alice],
  ])('allows it when %s: sessions are revoked before the deletion', async (_, id, actor) => {
    const { service, repo, tokens } = setup();
    await service.deleteUserById(id, actor);
    expect(tokens.revokeAll).toHaveBeenCalledWith(id);
    expect(repo.deleteUserById).toHaveBeenCalledWith(id);
    expect(tokens.revokeAll.mock.invocationCallOrder[0]).toBeLessThan(repo.deleteUserById.mock.invocationCallOrder[0]);
  });

  it('forbids a non-admin from deleting someone else, with no side effects', async () => {
    const { service, repo, tokens } = setup();
    await expect(service.deleteUserById('bob', alice)).rejects.toBeInstanceOf(ForbiddenException);
    expect(tokens.revokeAll).not.toHaveBeenCalled();
    expect(repo.deleteUserById).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown user, with no side effects', async () => {
    const { service, repo, tokens } = setup();
    await expect(service.deleteUserById('ghost', admin)).rejects.toBeInstanceOf(NotFoundException);
    expect(tokens.revokeAll).not.toHaveBeenCalled();
    expect(repo.deleteUserById).not.toHaveBeenCalled();
  });
});

describe('UsersService.changeStatus(id, status, actor)', () => {
  it.each([UserStatus.SUSPENDED, UserStatus.DISABLED])('revokes every session when an admin sets %s', async (status) => {
    const { service, tokens } = setup();
    expect(await service.changeStatus('bob', status, admin)).toMatchObject({ status });
    expect(tokens.revokeAll).toHaveBeenCalledWith('bob');
  });

  it('does not revoke sessions when an admin re-activates a user', async () => {
    const { service, tokens } = setup();
    await service.changeStatus('bob', UserStatus.ACTIVE, admin);
    expect(tokens.revokeAll).not.toHaveBeenCalled();
  });

  it('forbids non-admins, even on their own account', async () => {
    const { service, repo } = setup();
    await expect(service.changeStatus('alice', UserStatus.ACTIVE, alice)).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.updateStatus).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown user', async () => {
    const { service } = setup();
    await expect(service.changeStatus('ghost', UserStatus.SUSPENDED, admin)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers 409 when an admin tries to suspend themselves, with no side effects', async () => {
    const { service, repo, tokens } = setup();
    await expect(service.changeStatus('admin', UserStatus.SUSPENDED, admin)).rejects.toBeInstanceOf(ConflictException);
    expect(repo.updateStatus).not.toHaveBeenCalled();
    expect(tokens.revokeAll).not.toHaveBeenCalled();
  });
});

describe('UsersService.changeRole(id, role, actor)', () => {
  it('changes the role and revokes the sessions, whose tokens carry the old role', async () => {
    const { service, repo, tokens } = setup();
    expect(await service.changeRole('bob', 'moderator', admin)).toMatchObject({ roles: ['moderator'] });
    expect(repo.updateRole).toHaveBeenCalledWith('bob', 'moderator');
    expect(tokens.revokeAll).toHaveBeenCalledWith('bob');
  });

  it('does nothing when the user already has that role', async () => {
    const { service, repo, tokens } = setup();
    expect(await service.changeRole('bob', 'user', admin)).toEqual(bob);
    expect(repo.updateRole).not.toHaveBeenCalled();
    expect(tokens.revokeAll).not.toHaveBeenCalled();
  });

  it('answers 409 when an admin changes their own role', async () => {
    const { service, repo } = setup();
    await expect(service.changeRole('admin', 'user', admin)).rejects.toBeInstanceOf(ConflictException);
    expect(repo.updateRole).not.toHaveBeenCalled();
  });

  it('forbids non-admins and answers 404 for an unknown user', async () => {
    const { service, repo } = setup();
    await expect(service.changeRole('bob', 'admin', alice)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.changeRole('ghost', 'admin', admin)).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.updateRole).not.toHaveBeenCalled();
  });
});

describe('UsersService.updateProfile(userId, changes)', () => {
  it('changes nickname and personal details of the caller', async () => {
    const { service, repo } = setup();
    const changes = { username: 'alice_new', firstName: 'Alice', lastName: null };
    expect(await service.updateProfile('alice', changes)).toMatchObject(changes);
    expect(repo.updateProfile).toHaveBeenCalledWith('alice', changes);
  });

  it('accepts the caller’s own current nickname (no change, no conflict)', async () => {
    const { service, repo } = setup();
    await service.updateProfile('alice', { username: 'alice' });
    expect(repo.updateProfile).toHaveBeenCalled();
  });

  it('answers 409 when the nickname belongs to someone else, with no write', async () => {
    const { service, repo } = setup();
    await expect(service.updateProfile('alice', { username: 'bob' })).rejects.toBeInstanceOf(ConflictException);
    expect(repo.updateProfile).not.toHaveBeenCalled();
  });

  it('answers 409 when the nickname is taken between the check and the write (P2002)', async () => {
    const { service, repo } = setup();
    repo.updateProfile.mockRejectedValueOnce({ code: 'P2002' });
    await expect(service.updateProfile('alice', { username: 'racer' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('does not look up the nickname when only personal details change', async () => {
    const { service, repo } = setup();
    await service.updateProfile('alice', { firstName: 'Alice' });
    expect(repo.findByUsername).not.toHaveBeenCalled();
  });
});
