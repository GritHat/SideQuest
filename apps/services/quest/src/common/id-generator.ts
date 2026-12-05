import { v7 } from 'uuid';

/** NestJS DI token for injecting an {@link IdGenerator} into use cases and services. */
export const ID_GENERATOR = Symbol('ID_GENERATOR');

/** Domain port for generating unique entity identifiers (UUIDv7, manifesto §6). */
export interface IdGenerator {
  next(): string;
}

/** Production adapter that generates time-ordered RFC 9562 UUIDv7 identifiers. */
export class UuidV7Generator implements IdGenerator {
  next(): string {
    return v7();
  }
}

/**
 * Deterministic test double for {@link IdGenerator}.
 * Returns the provided sequence of IDs in order, or generates sequential
 * UUIDv7-shaped IDs when constructed without arguments.
 */
export class FakeIdGenerator implements IdGenerator {
  private index = 0;

  constructor(private readonly ids?: string[]) {}

  next(): string {
    if (this.ids) {
      const value = this.ids[this.index++];
      if (value === undefined) {
        throw new Error('FakeIdGenerator exhausted');
      }
      return value;
    }
    this.index += 1;
    return `00000000-0000-7000-8000-${String(this.index).padStart(12, '0')}`;
  }
}
