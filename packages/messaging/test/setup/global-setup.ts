import { NatsContainer, type StartedNatsContainer } from '@testcontainers/nats';
import type { TestProject } from 'vitest/node';

export interface NatsTestServer {
  servers: string;
  user?: string;
  pass?: string;
}

declare module 'vitest' {
  export interface ProvidedContext {
    nats: NatsTestServer;
  }
}

/**
 * Provides a NATS server with JetStream to the integration tests: TEST_NATS_URL when
 * set (e.g. `nats://localhost:4222` from infra/compose.yaml), otherwise a disposable
 * container. Tests use unique stream subjects/durables, so a shared server is fine.
 */
export default async function setup(project: TestProject) {
  let container: StartedNatsContainer | undefined;
  let nats: NatsTestServer;

  if (process.env.TEST_NATS_URL) {
    nats = { servers: process.env.TEST_NATS_URL };
  } else {
    container = await new NatsContainer(
      process.env.TEST_NATS_IMAGE ?? 'nats:2.11-alpine',
    )
      .withJetStream()
      .start();
    const { servers, user, pass } = container.getConnectionOptions();
    nats = { servers: [servers ?? []].flat().join(','), user, pass };
  }

  project.provide('nats', nats);
  return async () => {
    await container?.stop();
  };
}
