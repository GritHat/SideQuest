import {
  changeRoleSchema,
  searchUsersQuerySchema,
  updateProfileSchema,
} from './users.schemas.js';

describe('updateProfileSchema (PATCH /me)', () => {
  it.each([
    [{ username: 'explorer' }],
    [{ firstName: 'Ada', lastName: 'Lovelace' }],
    [{ firstName: null }],
    [{ username: 'abc', firstName: 'A'.repeat(100) }],
  ])('accepts %j', (body) => {
    expect(updateProfileSchema.safeParse(body).success).toBe(true);
  });

  it('trims the values', () => {
    expect(
      updateProfileSchema.parse({
        username: '  explorer ',
        firstName: ' Ada ',
      }),
    ).toEqual({
      username: 'explorer',
      firstName: 'Ada',
    });
  });

  it.each([
    ['an empty body', {}],
    ['a nickname shorter than 3 (after trimming)', { username: ' ab ' }],
    ['a nickname longer than 64', { username: 'x'.repeat(65) }],
    ['a nickname set to null', { username: null }],
    ['an empty first name', { firstName: '   ' }],
    ['a last name longer than 100', { lastName: 'x'.repeat(101) }],
    ['the email (it has its own flow)', { email: 'new@sidequest.test' }],
    ['the role', { username: 'explorer', role: 'ADMIN' }],
  ])('rejects %s', (_case, body) => {
    expect(updateProfileSchema.safeParse(body).success).toBe(false);
  });
});

describe('searchUsersQuerySchema (GET /admin/users)', () => {
  it('defaults to the first 20 and coerces query strings', () => {
    expect(searchUsersQuerySchema.parse({})).toEqual({ limit: 20, offset: 0 });
    expect(
      searchUsersQuerySchema.parse({
        q: ' ada ',
        limit: '50',
        offset: '10',
        role: 'admin',
        status: 'SUSPENDED',
      }),
    ).toEqual({
      q: 'ada',
      limit: 50,
      offset: 10,
      role: 'admin',
      status: 'SUSPENDED',
    });
  });

  it.each([
    ['limit 0', { limit: '0' }],
    ['limit above 50', { limit: '51' }],
    ['a negative offset', { offset: '-1' }],
    ['an unknown role', { role: 'superuser' }],
    ['an unknown status', { status: 'BANNED' }],
    ['an empty search', { q: '  ' }],
    ['an unknown parameter', { sort: 'email' }],
  ])('rejects %s', (_case, query) => {
    expect(searchUsersQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('changeRoleSchema', () => {
  it('accepts the three roles and nothing else', () => {
    for (const role of ['user', 'moderator', 'admin']) {
      expect(changeRoleSchema.safeParse({ role }).success).toBe(true);
    }
    expect(changeRoleSchema.safeParse({ role: 'ADMIN' }).success).toBe(false);
    expect(changeRoleSchema.safeParse({}).success).toBe(false);
  });
});
