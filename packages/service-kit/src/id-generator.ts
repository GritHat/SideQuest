import { v7 } from 'uuid';

/**
 * NestJS injection token for the IdGenerator port.
 */
export const ID_GENERATOR = Symbol('ID_GENERATOR');

/**
 * Domain port responsible for generating entity identifiers.
 *
 * Production implementations must generate UUIDv7 identifiers
 * according to RFC 9562.
 */
export interface IdGenerator {
  next(): string;
}

/**
 * Production adapter backed by the uuid library.
 */
export class UuidV7Generator implements IdGenerator {
  next(): string {
    return v7();
  }
}

/**
 * Deterministic test implementation of IdGenerator.
 *
 * Returns predefined identifiers in insertion order.
 * Throws when the sequence is exhausted.
 */
export class FakeIdGenerator implements IdGenerator {
  private index = 0;

  constructor(private readonly ids: readonly string[]) {}

  next(): string {
    if (this.index >= this.ids.length) {
      throw new Error('FakeIdGenerator exhausted');
    }

    return this.ids[this.index++];
  }

  get generatedCount(): number {
    return this.index;
  }
}
