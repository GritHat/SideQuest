import { updateProfileSchema } from './users.schemas.js';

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
