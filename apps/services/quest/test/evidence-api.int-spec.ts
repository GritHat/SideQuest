import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { inject } from 'vitest';

import { APP_OPTIONS, configureApp } from '../src/app.setup.js';
import { AttemptsService } from '../src/attempts/application/attempts.service.js';
import { MAX_EVIDENCE_FILE_BYTES } from '../src/attempts/domain/evidence.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AUDIENCE, FakeIdentity, ISSUER } from './auth.js';

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03,
]);
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

describe('Progress & Evidence API (R05 over HTTP)', () => {
  let app: NestExpressApplication;
  let identity: FakeIdentity;
  const ids = new UuidV7Generator();
  const author = ids.next();
  const explorer = ids.next();
  const other = ids.next();
  const admin = ids.next();
  const createdMissionIds: string[] = [];
  const createdAttemptIds: string[] = [];

  beforeAll(async () => {
    identity = await FakeIdentity.start();
    Object.assign(process.env, {
      DATABASE_URL: inject('databaseUrl'),
      JWKS_URL: identity.jwksUrl,
      JWT_ISSUER: ISSUER,
      JWT_AUDIENCE: AUDIENCE,
    });
    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(
      moduleRef.createNestApplication<NestExpressApplication>(APP_OPTIONS),
    );
    await app.init();
  });

  afterAll(async () => {
    const prisma = app?.get(PrismaService);
    const aggregateIds = [...createdMissionIds, ...createdAttemptIds];
    if (aggregateIds.length > 0) {
      await prisma?.outboxEvent.deleteMany({
        where: { aggregateId: { in: aggregateIds } },
      });
    }
    if (createdMissionIds.length > 0) {
      await prisma?.attempt.deleteMany({
        where: { missionId: { in: createdMissionIds } },
      });
      await prisma?.mission.deleteMany({
        where: { id: { in: createdMissionIds } },
      });
    }
    await app?.close();
    await identity?.stop();
  });

  const http = () => request(app.getHttpServer());
  const as = (userId: string, roles = ['user']) => ({
    Authorization: `Bearer ${identity.token(userId, {}, { roles })}`,
  });

  async function createPublishedMissionAndAccept(explorerId = explorer) {
    const draftRes = await http()
      .post('/api/quests/missions')
      .set(as(author))
      .send({
        title: 'R05 Integration Quest',
        presentation: 'Complete self, text and photo objectives',
        category: 'URBAN',
        difficulty: 'MEDIUM',
        mode: 'ORDINARY',
        objectives: [
          {
            order: 1,
            title: 'Self check',
            description: 'Confirm arrival',
            kind: 'SELF_REPORTED',
          },
          {
            order: 2,
            title: 'Text clue',
            description: 'Copy the inscription',
            kind: 'EVIDENCE_REQUIRED',
            evidenceFormat: 'TEXT',
          },
          {
            order: 3,
            title: 'Photo proof',
            description: 'Snap the landmark',
            kind: 'EVIDENCE_REQUIRED',
            evidenceFormat: 'IMAGE',
          },
        ],
      })
      .expect(201);

    const mission = draftRes.body as {
      id: string;
      objectives: { id: string; order: number }[];
    };
    createdMissionIds.push(mission.id);

    await http()
      .post(`/api/quests/missions/${mission.id}/publish`)
      .set(as(author))
      .expect(200);

    const attemptsService = app.get(AttemptsService);
    const accepted = await attemptsService.acceptMission({
      missionId: mission.id,
      explorerId,
    });
    createdAttemptIds.push(accepted.attemptId);

    const [selfObj, textObj, imageObj] = mission.objectives;
    return {
      missionId: mission.id,
      attemptId: accepted.attemptId,
      selfObjId: selfObj.id,
      textObjId: textObj.id,
      imageObjId: imageObj.id,
    };
  }

  it('runs the full R05 lifecycle: complete, text/image upload, blob auth, rejection+resubmit, approval & outbox events', async () => {
    const { missionId, attemptId, selfObjId, textObjId, imageObjId } =
      await createPublishedMissionAndAccept();

    // 1. Complete SELF_REPORTED objective
    const completeRes = await http()
      .post(
        `/api/quests/attempts/${attemptId}/objectives/${selfObjId}/complete`,
      )
      .set(as(explorer))
      .expect(200);
    expect(completeRes.body.status).toBe('IN_PROGRESS');

    // 2. Submit TEXT evidence
    const textRes = await http()
      .post(
        `/api/quests/attempts/${attemptId}/objectives/${textObjId}/evidence/text`,
      )
      .set(as(explorer))
      .send({ text: '  Anno 1420  ' })
      .expect(201);
    expect(textRes.body.evidence.textContent).toBe('Anno 1420');
    expect(textRes.body.attempt.status).toBe('IN_PROGRESS');

    // 3. Submit IMAGE evidence -> moves attempt to IN_REVIEW
    const imgRes = await http()
      .post(
        `/api/quests/attempts/${attemptId}/objectives/${imageObjId}/evidence/image`,
      )
      .set(as(explorer))
      .set('Content-Type', 'image/png')
      .send(VALID_PNG)
      .expect(201);
    expect(imgRes.body.evidence.mimeType).toBe('image/png');
    expect(imgRes.body.attempt.status).toBe('IN_REVIEW');
    const firstImgId = imgRes.body.evidence.id as string;

    // 4. Blob download authorization (ADR-12)
    const blobRes = await http()
      .get(`/api/quests/evidences/${firstImgId}/blob`)
      .set(as(author))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(blobRes.headers['content-type']).toMatch(/^image\/png/);
    expect(blobRes.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(blobRes.body as Buffer, VALID_PNG)).toBe(0);

    const forbiddenBlob = await http()
      .get(`/api/quests/evidences/${firstImgId}/blob`)
      .set(as(other))
      .expect(403);
    expect(forbiddenBlob.headers['content-type']).toMatch(
      /application\/problem\+json/,
    );

    // 5. Author lists pending evidences
    const pendingRes = await http()
      .get(`/api/quests/missions/${missionId}/evidences?pendingOnly=true`)
      .set(as(author))
      .expect(200);
    expect(pendingRes.body).toHaveLength(2);

    // 6. Approve text evidence
    await http()
      .post(`/api/quests/evidences/${textRes.body.evidence.id}/review`)
      .set(as(author))
      .send({ decision: 'APPROVED' })
      .expect(200);

    // 7. Reject image evidence without feedback -> 422 problem+json (RD-07)
    const noFeedback = await http()
      .post(`/api/quests/evidences/${firstImgId}/review`)
      .set(as(author))
      .send({ decision: 'REJECTED' })
      .expect(422);
    expect(noFeedback.headers['content-type']).toMatch(
      /application\/problem\+json/,
    );

    // 8. Reject with feedback -> IN_PROGRESS, resubmit JPEG -> IN_REVIEW, admin approves -> SUCCEEDED
    const rejectRes = await http()
      .post(`/api/quests/evidences/${firstImgId}/review`)
      .set(as(author))
      .send({ decision: 'REJECTED', feedback: 'Too blurry' })
      .expect(200);
    expect(rejectRes.body.attempt.status).toBe('IN_PROGRESS');

    const resubmitRes = await http()
      .post(
        `/api/quests/attempts/${attemptId}/objectives/${imageObjId}/evidence/image`,
      )
      .set(as(explorer))
      .set('Content-Type', 'application/octet-stream')
      .send(VALID_JPEG)
      .expect(201);
    expect(resubmitRes.body.evidence.mimeType).toBe('image/jpeg');
    expect(resubmitRes.body.attempt.status).toBe('IN_REVIEW');

    const finalReview = await http()
      .post(`/api/quests/evidences/${resubmitRes.body.evidence.id}/review`)
      .set(as(admin, ['admin']))
      .send({ decision: 'APPROVED', feedback: 'Crystal clear' })
      .expect(200);
    expect(finalReview.body.attempt.status).toBe('SUCCEEDED');

    // 9. Outbox has quest.evidence.reviewed.v1 and quest.attempt.finished.v1 (SUCCEEDED, 120 XP)
    const prisma = app.get(PrismaService);
    const outbox = await prisma.outboxEvent.findMany({
      where: { aggregateId: attemptId },
      orderBy: { aggregateVersion: 'asc' },
    });
    expect(outbox.map((row) => row.eventType)).toEqual([
      'quest.attempt.accepted.v1',
      'quest.evidence.reviewed.v1',
      'quest.evidence.reviewed.v1',
      'quest.evidence.reviewed.v1',
      'quest.attempt.finished.v1',
    ]);
    expect(outbox[4].payload).toMatchObject({
      outcome: 'SUCCEEDED',
      xp: 120,
    });
  });

  it('rejects spoofed MIME types with 415 and oversized files (> 5 MiB) with 413 problem+json (ADR-12)', async () => {
    const { attemptId, imageObjId } = await createPublishedMissionAndAccept(
      ids.next(),
    );

    // Spoofed Content-Type: image/png with HTML bytes -> 415
    const spoofed = await http()
      .post(
        `/api/quests/attempts/${attemptId}/objectives/${imageObjId}/evidence/image`,
      )
      .set(as(explorer))
      .set('Content-Type', 'image/png')
      .send(Buffer.from('<html>not a png</html>'));
    // Note: explorer here is not the owner of this attempt; test with a fresh explorer below
    expect(spoofed.status).toBe(403);

    const secondExplorer = ids.next();
    const second = await createPublishedMissionAndAccept(secondExplorer);

    const unsupported = await http()
      .post(
        `/api/quests/attempts/${second.attemptId}/objectives/${second.imageObjId}/evidence/image`,
      )
      .set(as(secondExplorer))
      .set('Content-Type', 'image/png')
      .send(Buffer.from('<html>not a png</html>'))
      .expect(415);
    expect(unsupported.headers['content-type']).toMatch(
      /application\/problem\+json/,
    );

    const oversized = Buffer.alloc(MAX_EVIDENCE_FILE_BYTES + 1, 0);
    VALID_JPEG.copy(oversized, 0);
    const tooLarge = await http()
      .post(
        `/api/quests/attempts/${second.attemptId}/objectives/${second.imageObjId}/evidence/image`,
      )
      .set(as(secondExplorer))
      .set('Content-Type', 'image/jpeg')
      .send(oversized)
      .expect(413);
    expect(tooLarge.headers['content-type']).toMatch(
      /application\/problem\+json/,
    );

    // Unauthenticated request -> 401
    await http()
      .get(`/api/quests/attempts/${second.attemptId}/evidences`)
      .expect(401);
  });
});
