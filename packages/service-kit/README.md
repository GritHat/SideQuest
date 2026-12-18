# @sidequest/service-kit

NestJS plumbing that identity, quest and notifications share (manifesto §8): **no domain logic**. Before this package each service kept its own copy of these files, and SonarQube counted them as duplicated code.

| Export | What it does |
|---|---|
| `Clock`, `CLOCK`, `SystemClock`, `FakeClock` | The injected clock (manifesto §7: no real `sleep` in tests) |
| `IdGenerator`, `ID_GENERATOR`, `UuidV7Generator`, `FakeIdGenerator` | UUIDv7 ids, and fixed ids for tests |
| `configureHttpApp`, `APP_OPTIONS` | The HTTP pipeline: trust proxy, CSRF, security headers, global prefix, zod validation as 400 |
| `ProblemDetailsFilter` | Every error as RFC 9457 `application/problem+json`; override `toHttp()` to map domain errors |
| `CookieJwtBearerProvider`, `identityTokenOptions`, `readCookie` | Reads the access token from the `sq_access` cookie too; verification options for identity's JWKS (ML-DSA-44) |
| `OutboxTableStore`, `NatsOutboxRelayService` | The Prisma `outbox` table as an `OutboxStore`, and the relay that publishes it to JetStream when `NATS_URL` is set |
| `nodeEnv`, `optionalUrl`, `originList`, `trustProxy`, `jwtVerifierEnv` | Env fields read the same way by every service |

Each service keeps a thin file with what is its own: its API prefix, its realm, its `validate()`, its producer name.
