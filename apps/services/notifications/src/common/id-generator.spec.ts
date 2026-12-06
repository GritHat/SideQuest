import { FakeIdGenerator, UuidV7Generator } from './id-generator.js';

const UUID_V7_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('UuidV7Generator', () => {
  it('generates unique RFC 9562 UUIDv7 values', () => {
    const generator = new UuidV7Generator();
    const ids = Array.from({ length: 50 }, () => generator.next());

    for (const id of ids) {
      expect(id).toMatch(UUID_V7_REGEX);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('FakeIdGenerator', () => {
  it('returns predefined IDs in order, tracks generatedCount, and throws when exhausted', () => {
    const generator = new FakeIdGenerator(['notification-1', 'notification-2']);
    expect(generator.generatedCount).toBe(0);

    expect(generator.next()).toBe('notification-1');
    expect(generator.next()).toBe('notification-2');
    expect(generator.generatedCount).toBe(2);

    expect(() => generator.next()).toThrow('FakeIdGenerator exhausted');
  });
});
