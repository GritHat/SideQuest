import { readCookie } from './jwt-cookie.js';

describe('readCookie', () => {
  it('extracts and URI-decodes the named cookie among multiple cookies', () => {
    expect(
      readCookie('other=1; sq_access=tok%2Een; flag=true', 'sq_access'),
    ).toBe('tok.en');
  });

  it('returns undefined when absent or malformed without throwing', () => {
    expect(readCookie(undefined, 'sq_access')).toBeUndefined();
    expect(readCookie('other=1', 'sq_access')).toBeUndefined();
    expect(readCookie('sq_access=%E0%A4%A', 'sq_access')).toBeUndefined();
  });
});
