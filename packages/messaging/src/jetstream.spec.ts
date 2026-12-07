import { handleMessage } from './jetstream.js';

const valid = {
  eventId: '0193a5b0-7c1e-7000-8000-000000000001',
  type: 'quest.attempt.accepted.v1',
  occurredAt: '2026-12-07T10:00:00.000Z',
  producer: 'quest',
  aggregateId: 'a-1',
  aggregateVersion: 1,
  payload: {},
};

function message(body: () => unknown) {
  return { json: vi.fn(body), ack: vi.fn(), nak: vi.fn(), term: vi.fn() };
}

describe('handleMessage', () => {
  it('acknowledges after the handler succeeds', async () => {
    const msg = message(() => valid);
    const handler = vi.fn(async () => {});

    expect(await handleMessage(msg, { handler })).toBe('handled');
    expect(handler).toHaveBeenCalledWith(valid);
    expect(msg.ack).toHaveBeenCalledOnce();
    expect(msg.nak).not.toHaveBeenCalled();
  });

  it('asks for a later redelivery when the handler throws', async () => {
    const msg = message(() => valid);
    const onError = vi.fn();
    const failure = new Error('database down');

    const result = await handleMessage(msg, {
      handler: async () => {
        throw failure;
      },
      retryDelayMs: 2_000,
      onError,
    });

    expect(result).toBe('retry');
    expect(msg.nak).toHaveBeenCalledWith(2_000);
    expect(msg.ack).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(failure, valid);
  });

  it.each([
    [
      'not JSON',
      () => {
        throw new SyntaxError('Unexpected token');
      },
    ],
    ['not an envelope', () => ({ hello: 'world' })],
  ])(
    'drops a message that is %s, without calling the handler',
    async (_case, body) => {
      const msg = message(body);
      const handler = vi.fn(async () => {});

      expect(await handleMessage(msg, { handler })).toBe('rejected');
      expect(msg.term).toHaveBeenCalledOnce();
      expect(handler).not.toHaveBeenCalled();
      expect(msg.ack).not.toHaveBeenCalled();
    },
  );
});
