import { execFileSync } from 'node:child_process';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

export default async function setup(
  project: TestProject,
): Promise<() => Promise<void>> {
  const image =
    process.env.TEST_POSTGRES_IMAGE ?? 'postgis/postgis:17-3.5-alpine';

  let container: StartedPostgreSqlContainer | undefined;
  try {
    container = await new PostgreSqlContainer(image).start();
    const databaseUrl = container.getConnectionUri();

    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
      },
      stdio: 'inherit',
    });

    project.provide('databaseUrl', databaseUrl);
  } catch (error) {
    await container?.stop();
    throw error;
  }

  return async () => {
    await container?.stop();
  };
}
