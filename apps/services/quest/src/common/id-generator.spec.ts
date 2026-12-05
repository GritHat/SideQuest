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
  it('returns a deterministic sequence from explicit IDs or sequential defaults', () => {
    const explicit = new FakeIdGenerator(['quest-1', 'quest-2']);
    expect(explicit.next()).toBe('quest-1');
    expect(explicit.next()).toBe('quest-2');
    expect(() => explicit.next()).toThrow('FakeIdGenerator exhausted');

    const sequential = new FakeIdGenerator();
    expect(sequential.next()).toBe('00000000-0000-7000-8000-000000000001');
    expect(sequential.next()).toBe('00000000-0000-7000-8000-000000000002');
  });
});
